/**
 * Playground API (agentic-proxy): talks to the hub's client-facing OpenAI
 * surface (`/v1/models`, `/v1/chat/completions`) with a client access key,
 * not the management key. Streaming uses fetch + ReadableStream so deltas
 * render as they arrive; no axios here.
 */

import { normalizeApiBase } from '@/utils/connection';
import { isRecord } from '@/utils/helpers';

export interface PlaygroundModel {
  id: string;
  ownedBy: string;
}

export interface PlaygroundMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface PlaygroundRequest {
  model: string;
  messages: PlaygroundMessage[];
  maxTokens?: number;
  temperature?: number;
  stream: boolean;
}

export interface PlaygroundUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  cacheReadTokens?: number;
  reasoningTokens?: number;
}

/** Decoded `X-CPA-TRACE-ID`: `<yyyymmddhhmmss>-<authIndex>-<requestId>`. */
export interface CpaTrace {
  raw: string;
  authIndex: string;
  requestId: string;
}

export interface PlaygroundTurnDetails {
  status: number;
  requestedModel: string;
  returnedModel?: string;
  latencyMs: number;
  firstTokenMs?: number;
  usage?: PlaygroundUsage;
  finishReason?: string;
  trace?: CpaTrace;
  requestId?: string;
  provider?: string;
  responseId?: string;
}

export interface PlaygroundError {
  status: number;
  body: string;
}

export interface StreamCallbacks {
  onContent: (delta: string) => void;
  onReasoning: (delta: string) => void;
}

export interface ChatChunkResult {
  content: string;
  reasoning: string;
  model?: string;
  finishReason?: string;
  usage?: PlaygroundUsage;
  responseId?: string;
}

const readNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const readString = (value: unknown): string | undefined =>
  typeof value === 'string' && value ? value : undefined;

export const parseUsage = (value: unknown): PlaygroundUsage | undefined => {
  if (!isRecord(value)) return undefined;
  const promptDetails = isRecord(value.prompt_tokens_details) ? value.prompt_tokens_details : {};
  const completionDetails = isRecord(value.completion_tokens_details)
    ? value.completion_tokens_details
    : {};
  const usage: PlaygroundUsage = {
    promptTokens: readNumber(value.prompt_tokens),
    completionTokens: readNumber(value.completion_tokens),
    totalTokens: readNumber(value.total_tokens),
    cacheReadTokens:
      readNumber(promptDetails.cached_tokens) ?? readNumber(value.cache_read_input_tokens),
    reasoningTokens: readNumber(completionDetails.reasoning_tokens),
  };
  return Object.values(usage).some((entry) => entry !== undefined) ? usage : undefined;
};

/** Reads one chat.completion (chunk or full) object into text deltas and metadata. */
export const readChatPayload = (payload: unknown): ChatChunkResult => {
  const result: ChatChunkResult = { content: '', reasoning: '' };
  if (!isRecord(payload)) return result;
  result.model = readString(payload.model);
  result.responseId = readString(payload.id);
  result.usage = parseUsage(payload.usage);
  const choices = Array.isArray(payload.choices) ? payload.choices : [];
  for (const choice of choices) {
    if (!isRecord(choice)) continue;
    const part = isRecord(choice.delta) ? choice.delta : isRecord(choice.message) ? choice.message : null;
    if (part) {
      if (typeof part.content === 'string') result.content += part.content;
      const reasoning = part.reasoning_content ?? part.reasoning;
      if (typeof reasoning === 'string') result.reasoning += reasoning;
    }
    const finish = readString(choice.finish_reason);
    if (finish) result.finishReason = finish;
  }
  return result;
};

/**
 * Incremental SSE parser. Feed raw text; it yields the `data:` payload of
 * every complete event and keeps the unfinished tail for the next call.
 */
export class SseParser {
  private buffer = '';

  push(text: string): string[] {
    this.buffer += text;
    const events: string[] = [];
    let boundary = this.findBoundary();
    while (boundary) {
      const block = this.buffer.slice(0, boundary.index);
      this.buffer = this.buffer.slice(boundary.index + boundary.length);
      const data = SseParser.extractData(block);
      if (data !== null) events.push(data);
      boundary = this.findBoundary();
    }
    return events;
  }

  flush(): string[] {
    const rest = this.buffer;
    this.buffer = '';
    const data = SseParser.extractData(rest);
    return data !== null ? [data] : [];
  }

  private findBoundary(): { index: number; length: number } | null {
    const lf = this.buffer.indexOf('\n\n');
    const crlf = this.buffer.indexOf('\r\n\r\n');
    if (lf === -1 && crlf === -1) return null;
    if (crlf !== -1 && (lf === -1 || crlf < lf)) return { index: crlf, length: 4 };
    return { index: lf, length: 2 };
  }

  private static extractData(block: string): string | null {
    const lines = block.split(/\r?\n/);
    const parts: string[] = [];
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      parts.push(line.slice(5).replace(/^ /, ''));
    }
    return parts.length ? parts.join('\n') : null;
  }
}

export const parseCpaTrace = (raw: string | null | undefined): CpaTrace | undefined => {
  const value = (raw ?? '').trim();
  if (!value) return undefined;
  const first = value.indexOf('-');
  const second = first === -1 ? -1 : value.indexOf('-', first + 1);
  if (second === -1) return { raw: value, authIndex: '', requestId: value };
  return {
    raw: value,
    authIndex: value.slice(first + 1, second),
    requestId: value.slice(second + 1),
  };
};

const buildBase = (apiBase: string): string => normalizeApiBase(apiBase).replace(/\/+$/, '');

export const playgroundApi = {
  async listModels(apiBase: string, accessKey: string): Promise<PlaygroundModel[]> {
    const response = await fetch(`${buildBase(apiBase)}/v1/models`, {
      headers: { Authorization: `Bearer ${accessKey}` },
    });
    if (!response.ok) {
      throw { status: response.status, body: await response.text() } satisfies PlaygroundError;
    }
    const payload: unknown = await response.json();
    const data = isRecord(payload) && Array.isArray(payload.data) ? payload.data : [];
    return data
      .filter(isRecord)
      .map((entry) => ({ id: String(entry.id ?? ''), ownedBy: String(entry.owned_by ?? '') }))
      .filter((entry) => entry.id)
      .sort((left, right) => left.id.localeCompare(right.id));
  },

  /**
   * Sends one completion and resolves with the turn details once the body
   * has been fully consumed. Throws a `PlaygroundError` for non-2xx replies.
   */
  async complete(
    apiBase: string,
    accessKey: string,
    request: PlaygroundRequest,
    callbacks: StreamCallbacks,
    signal: AbortSignal
  ): Promise<PlaygroundTurnDetails> {
    const body: Record<string, unknown> = {
      model: request.model,
      messages: request.messages,
      stream: request.stream,
    };
    if (request.maxTokens !== undefined) body.max_tokens = request.maxTokens;
    if (request.temperature !== undefined) body.temperature = request.temperature;
    if (request.stream) body.stream_options = { include_usage: true };

    const startedAt = performance.now();
    const response = await fetch(`${buildBase(apiBase)}/v1/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    if (!response.ok) {
      throw { status: response.status, body: await response.text() } satisfies PlaygroundError;
    }

    const trace = parseCpaTrace(response.headers.get('x-cpa-trace-id'));
    const details: PlaygroundTurnDetails = {
      status: response.status,
      requestedModel: request.model,
      latencyMs: 0,
      trace,
      requestId:
        response.headers.get('x-request-id') ??
        response.headers.get('openai-request-id') ??
        trace?.requestId ??
        undefined,
      provider: response.headers.get('x-cpa-provider') ?? undefined,
    };

    const absorb = (chunk: ChatChunkResult) => {
      if (chunk.content) {
        if (details.firstTokenMs === undefined) details.firstTokenMs = performance.now() - startedAt;
        callbacks.onContent(chunk.content);
      }
      if (chunk.reasoning) {
        if (details.firstTokenMs === undefined) details.firstTokenMs = performance.now() - startedAt;
        callbacks.onReasoning(chunk.reasoning);
      }
      if (chunk.model) details.returnedModel = chunk.model;
      if (chunk.finishReason) details.finishReason = chunk.finishReason;
      if (chunk.usage) details.usage = chunk.usage;
      if (chunk.responseId) details.responseId = chunk.responseId;
    };

    const contentType = response.headers.get('content-type') ?? '';
    if (!request.stream || !contentType.includes('text/event-stream') || !response.body) {
      const text = await response.text();
      try {
        absorb(readChatPayload(JSON.parse(text)));
      } catch {
        throw { status: response.status, body: text } satisfies PlaygroundError;
      }
      details.latencyMs = performance.now() - startedAt;
      return details;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const parser = new SseParser();
    const handle = (data: string) => {
      if (data.trim() === '[DONE]') return;
      try {
        absorb(readChatPayload(JSON.parse(data)));
      } catch {
        // Ignore keep-alive or non-JSON frames.
      }
    };
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      parser.push(decoder.decode(value, { stream: true })).forEach(handle);
    }
    parser.push(decoder.decode()).forEach(handle);
    parser.flush().forEach(handle);
    details.latencyMs = performance.now() - startedAt;
    return details;
  },
};

export const isPlaygroundError = (value: unknown): value is PlaygroundError =>
  isRecord(value) && typeof value.status === 'number' && typeof value.body === 'string';
