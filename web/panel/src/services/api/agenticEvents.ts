/**
 * agentic-proxy live request stream (fork addition).
 *
 * GET /v8/management/agentic/events is Server-Sent Events. EventSource cannot
 * send the management key header, so the stream is read with fetch and the
 * same Authorization header the axios client uses; the SSE framing is parsed
 * here. The hub replays its last 200 end events before going live and sends a
 * ": ping" comment every 15 s.
 */

import { computeApiUrl } from '@/utils/connection';

export type LiveEventType = 'request_start' | 'request_end';

export interface LiveEvent {
  type: LiveEventType;
  ts: string;
  request_id: string;
  client: string;
  api_key_hash: string;
  session_id: string;
  provider: string;
  model: string;
  alias: string;
  auth_id: string;
  auth_email: string;
  status: number;
  failed: boolean;
  failure_code: string;
  latency_ms: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
}

export const EVENTS_PATH = '/agentic/events';

export function eventsUrl(apiBase: string): string {
  return `${computeApiUrl(apiBase)}${EVENTS_PATH}`;
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

/** Validates one SSE data payload; returns null for anything that is not an event. */
export function parseLiveEvent(raw: string): LiveEvent | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const record = data as Record<string, unknown>;
  const type = record.type;
  if (type !== 'request_start' && type !== 'request_end') return null;
  const requestID = str(record.request_id);
  if (!requestID) return null;
  return {
    type,
    ts: str(record.ts),
    request_id: requestID,
    client: str(record.client) || 'unattributed',
    api_key_hash: str(record.api_key_hash),
    session_id: str(record.session_id),
    provider: str(record.provider),
    model: str(record.model) || 'unknown',
    alias: str(record.alias),
    auth_id: str(record.auth_id),
    auth_email: str(record.auth_email),
    status: num(record.status),
    failed: record.failed === true,
    failure_code: str(record.failure_code),
    latency_ms: num(record.latency_ms),
    input_tokens: num(record.input_tokens),
    output_tokens: num(record.output_tokens),
    cache_read_tokens: num(record.cache_read_tokens),
    cache_write_tokens: num(record.cache_write_tokens),
  };
}

export interface SseFrame {
  event: string;
  data: string;
}

/**
 * Splits buffered SSE text into complete frames. Returns the frames and the
 * unconsumed remainder (a partial frame still waiting for its blank line).
 * Comment lines (": ping") are dropped.
 */
export function parseSseBuffer(buffer: string): { frames: SseFrame[]; rest: string } {
  const normalized = buffer.replace(/\r\n/g, '\n');
  const frames: SseFrame[] = [];
  let start = 0;
  for (;;) {
    const end = normalized.indexOf('\n\n', start);
    if (end === -1) break;
    const block = normalized.slice(start, end);
    start = end + 2;
    let event = 'message';
    const data: string[] = [];
    for (const line of block.split('\n')) {
      if (!line || line.startsWith(':')) continue;
      const colon = line.indexOf(':');
      const field = colon === -1 ? line : line.slice(0, colon);
      let value = colon === -1 ? '' : line.slice(colon + 1);
      if (value.startsWith(' ')) value = value.slice(1);
      if (field === 'event') event = value;
      else if (field === 'data') data.push(value);
    }
    if (data.length > 0) frames.push({ event, data: data.join('\n') });
  }
  return { frames, rest: normalized.slice(start) };
}

export class LiveStreamUnsupportedError extends Error {}

export interface StreamOptions {
  apiBase: string;
  managementKey: string;
  signal: AbortSignal;
  onOpen?: () => void;
  onEvent: (event: LiveEvent) => void;
}

/**
 * Reads the stream until the server closes it or `signal` aborts. Resolves on
 * a clean close, rejects with LiveStreamUnsupportedError on a 404 (an older
 * hub) and with the transport error otherwise; the caller owns reconnects.
 */
export async function readLiveStream({ apiBase, managementKey, signal, onOpen, onEvent }: StreamOptions): Promise<void> {
  const response = await fetch(eventsUrl(apiBase), {
    headers: { Accept: 'text/event-stream', Authorization: `Bearer ${managementKey}` },
    cache: 'no-store',
    signal,
  });
  if (response.status === 404) throw new LiveStreamUnsupportedError('events stream not available');
  if (!response.ok || !response.body) throw new Error(`events stream failed: ${response.status}`);
  onOpen?.();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    const { frames, rest } = parseSseBuffer(buffer);
    buffer = rest;
    for (const frame of frames) {
      const event = parseLiveEvent(frame.data);
      if (event) onEvent(event);
    }
  }
}
