import { describe, expect, test } from 'bun:test';
import { parseLiveEvent, parseSseBuffer, type LiveEvent } from '../src/services/api/agenticEvents';
import {
  appendEvents,
  buildFlowGraph,
  inFlight,
  inWindow,
  ModelSlots,
  requestsPerMinute,
  type StoredEvent,
} from '../src/features/live/flow';

const base: LiveEvent = {
  type: 'request_end',
  ts: '2026-12-08T10:00:00Z',
  request_id: 'r1',
  client: 'sk-…ijkl',
  api_key_hash: 'abcd',
  session_id: 's1',
  provider: 'claude',
  model: 'claude-fable-5-1',
  alias: '',
  auth_id: 'auth-1',
  auth_email: 'me@example.com',
  status: 200,
  failed: false,
  failure_code: '',
  latency_ms: 1200,
  input_tokens: 10,
  output_tokens: 20,
  cache_read_tokens: 0,
  cache_write_tokens: 0,
};

const stored = (overrides: Partial<LiveEvent>, atMs: number): StoredEvent => ({
  event: { ...base, ...overrides },
  atMs,
  seenMs: atMs,
});

describe('SSE parsing', () => {
  test('splits complete frames, drops comments, keeps the partial tail', () => {
    const { frames, rest } = parseSseBuffer(
      ': connected\n\nevent: request_end\ndata: {"a":1}\n\n: ping\n\nevent: request_end\ndata: {"b"'
    );
    expect(frames).toEqual([{ event: 'request_end', data: '{"a":1}' }]);
    expect(rest).toBe('event: request_end\ndata: {"b"');
  });

  test('parseLiveEvent validates type and request id, defaults the rest', () => {
    expect(parseLiveEvent('not json')).toBeNull();
    expect(parseLiveEvent('{"type":"other","request_id":"x"}')).toBeNull();
    expect(parseLiveEvent('{"type":"request_end"}')).toBeNull();
    const event = parseLiveEvent('{"type":"request_end","request_id":"x","failed":true,"status":429}');
    expect(event?.client).toBe('unattributed');
    expect(event?.model).toBe('unknown');
    expect(event?.failed).toBe(true);
    expect(event?.status).toBe(429);
  });
});

describe('event window', () => {
  const now = Date.parse('2026-12-08T10:10:00Z');

  test('appendEvents dedupes by type and id and drops events past retention', () => {
    const old = stored({ request_id: 'old' }, now - 11 * 60_000);
    const fresh = stored({ request_id: 'r1' }, now - 1000);
    const merged = appendEvents([old], [fresh, stored({ request_id: 'r1' }, now - 500)], now);
    expect(merged.map((entry) => entry.event.request_id)).toEqual(['r1']);
  });

  test('window and rpm respect their cutoffs', () => {
    const events = [
      stored({ request_id: 'a' }, now - 30_000),
      stored({ request_id: 'b' }, now - 90_000),
      stored({ request_id: 'c' }, now - 6 * 60_000),
    ];
    expect(inWindow(events, now, 1).length).toBe(1);
    expect(inWindow(events, now, 5).length).toBe(2);
    expect(inWindow(events, now, 10).length).toBe(3);
    expect(requestsPerMinute(events, now)).toBe(1);
  });

  test('inFlight reports zero and unobserved when only end events exist', () => {
    expect(inFlight([stored({}, now)])).toEqual({ count: 0, observed: false });
    const withStart = [stored({ type: 'request_start', request_id: 'x' }, now), stored({ request_id: 'y' }, now)];
    expect(inFlight(withStart)).toEqual({ count: 1, observed: true });
  });
});

describe('flow graph', () => {
  const now = Date.parse('2026-12-08T10:10:00Z');

  test('builds three columns, weighted edges and failure counts', () => {
    const events = [
      stored({ request_id: '1' }, now - 1000),
      stored({ request_id: '2', failed: true, status: 500 }, now - 2000),
      stored({ request_id: '3', client: 'codex', model: 'gpt-5.5', provider: 'codex', auth_id: 'auth-2', auth_email: '' }, now - 3000),
    ];
    const graph = buildFlowGraph(events);
    expect(graph.clients.map((node) => node.label)).toEqual(['sk-…ijkl', 'codex']);
    expect(graph.models.map((node) => node.label)).toEqual(['claude-fable-5-1', 'gpt-5.5']);
    expect(graph.accounts.map((node) => node.identity)).toEqual(['me@example.com', 'auth-2']);
    expect(graph.edges.length).toBe(4);
    const heavy = graph.edges.find((edge) => edge.id === 'c:sk-…ijkl>m:claude-fable-5-1');
    expect(heavy?.requests).toBe(2);
    expect(heavy?.failed).toBe(1);
    expect(graph.maxEdgeRequests).toBe(2);
    expect(graph.models[0].failed).toBe(1);
  });

  test('model slots are stable and fold the tail into other', () => {
    const slots = new ModelSlots();
    expect(slots.slot('a')).toBe(0);
    expect(slots.slot('b')).toBe(1);
    expect(slots.slot('a')).toBe(0);
    for (const name of ['c', 'd', 'e', 'f', 'g']) slots.slot(name);
    expect(slots.isOther('g')).toBe(true);
    expect(slots.isOther('a')).toBe(false);
  });
});
