import { describe, expect, test } from 'bun:test';
import {
  SseParser,
  parseCpaTrace,
  parseUsage,
  readChatPayload,
} from '../src/services/api/playground';

describe('Playground SSE parsing', () => {
  test('yields data payloads across chunk boundaries and ignores comments', () => {
    const parser = new SseParser();
    const first = parser.push('data: {"a":1}\n\n: keep-alive\n\ndata: {"b"');
    expect(first).toEqual(['{"a":1}']);
    const second = parser.push(':2}\r\n\r\ndata: [DONE]');
    expect(second).toEqual(['{"b":2}']);
    expect(parser.flush()).toEqual(['[DONE]']);
  });

  test('reads content, reasoning, finish reason and usage from chunks', () => {
    const chunk = readChatPayload({
      id: 'resp-1',
      model: 'gemini-2.5-flash',
      choices: [
        {
          index: 0,
          delta: { role: 'assistant', content: 'Hi!', reasoning_content: 'thinking' },
          finish_reason: 'stop',
        },
      ],
      usage: {
        prompt_tokens: 3,
        completion_tokens: 9,
        total_tokens: 12,
        prompt_tokens_details: { cached_tokens: 2 },
      },
    });
    expect(chunk.content).toBe('Hi!');
    expect(chunk.reasoning).toBe('thinking');
    expect(chunk.model).toBe('gemini-2.5-flash');
    expect(chunk.responseId).toBe('resp-1');
    expect(chunk.finishReason).toBe('stop');
    expect(chunk.usage).toEqual({
      promptTokens: 3,
      completionTokens: 9,
      totalTokens: 12,
      cacheReadTokens: 2,
      reasoningTokens: undefined,
    });
  });

  test('reads non-streamed message bodies too', () => {
    const chunk = readChatPayload({
      choices: [{ message: { role: 'assistant', content: 'Hello' }, finish_reason: 'length' }],
    });
    expect(chunk.content).toBe('Hello');
    expect(chunk.finishReason).toBe('length');
    expect(parseUsage(null)).toBeUndefined();
  });

  test('splits the CPA trace id into auth index and request id', () => {
    const trace = parseCpaTrace('20261207074436-17cbe8868c09d578-01a250bf-cc51-7207-9aea-0571ed88a4fc');
    expect(trace).toEqual({
      raw: '20261207074436-17cbe8868c09d578-01a250bf-cc51-7207-9aea-0571ed88a4fc',
      authIndex: '17cbe8868c09d578',
      requestId: '01a250bf-cc51-7207-9aea-0571ed88a4fc',
    });
    expect(parseCpaTrace('')).toBeUndefined();
  });
});
