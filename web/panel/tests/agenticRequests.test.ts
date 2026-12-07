import { describe, expect, test } from 'bun:test';
import {
  buildQueryString,
  filterParams,
  isClickHouseUnavailable,
  isQueryDisabled,
  parseClickHouseTime,
  periodParams,
} from '../src/services/api/agenticRequests';
import { isPeriodReady, periodRange } from '../src/features/requests/period';
import { deltaRatio, formatDelta, prettyBody, statusTone } from '../src/features/requests/format';

describe('agenticRequests query building', () => {
  test('presets map to the period shorthand, custom sends from/to', () => {
    expect(periodParams({ preset: '7d' })).toEqual({ period: '7d' });
    expect(
      periodParams({ preset: 'custom', from: '2026-12-01T00:00:00.000Z', to: '2026-12-02T00:00:00.000Z' })
    ).toEqual({ from: '2026-12-01T00:00:00.000Z', to: '2026-12-02T00:00:00.000Z' });
    expect(periodParams({ preset: 'custom' })).toEqual({ period: '24h' });
  });

  test('empty filters are dropped and values are URL-encoded', () => {
    const qs = buildQueryString([
      periodParams({ preset: '1h' }),
      filterParams({ model: ' claude-fable-5-1 ', provider: '', auth: 'me@example.com', status: '4xx' }),
      { limit: 100, cursor: '2026-12-07 10:00:00.000|abc' },
    ]);
    expect(qs).toBe(
      '?period=1h&model=claude-fable-5-1&auth=me%40example.com&status=4xx&limit=100&cursor=2026-12-07+10%3A00%3A00.000%7Cabc'
    );
  });

  test('ClickHouse timestamps parse as UTC', () => {
    expect(parseClickHouseTime('2026-12-07 13:21:45.331')).toBe(Date.UTC(2026, 11, 7, 13, 21, 45, 331));
    expect(parseClickHouseTime('2026-12-07T13:21:45Z')).toBe(Date.UTC(2026, 11, 7, 13, 21, 45));
    expect(parseClickHouseTime('')).toBeNull();
  });

  test('disabled and unavailable detection', () => {
    expect(isQueryDisabled({ enabled: false })).toBe(true);
    expect(isQueryDisabled({ enabled: true, from: '', to: '', rows: [] })).toBe(false);
    expect(isClickHouseUnavailable(Object.assign(new Error('x'), { status: 503 }))).toBe(true);
    expect(isClickHouseUnavailable(Object.assign(new Error('x'), { apiCode: 'clickhouse_unavailable' }))).toBe(true);
    expect(isClickHouseUnavailable(Object.assign(new Error('x'), { status: 400 }))).toBe(false);
  });
});

describe('period helpers', () => {
  test('ranges resolve from presets and reject unordered custom ranges', () => {
    const now = Date.UTC(2026, 11, 7, 12, 0, 0);
    expect(periodRange({ preset: '1h' }, now)).toEqual({ fromMs: now - 3_600_000, toMs: now });
    expect(isPeriodReady({ preset: 'custom', from: '2026-12-02T00:00:00Z', to: '2026-12-01T00:00:00Z' })).toBe(false);
    expect(isPeriodReady({ preset: 'custom', from: '2026-12-01T00:00:00Z', to: '2026-12-02T00:00:00Z' })).toBe(true);
  });
});

describe('format helpers', () => {
  test('delta formatting', () => {
    expect(formatDelta(deltaRatio(120, 100))).toBe('+20%');
    expect(formatDelta(deltaRatio(80, 100))).toBe('−20%');
    expect(formatDelta(deltaRatio(5, 0))).toBe('—');
  });

  test('status tone', () => {
    expect(statusTone({ status: 200, failed: 0 })).toBe('ok');
    expect(statusTone({ status: 200, failed: 1 })).toBe('bad');
    expect(statusTone({ status: 429, failed: 1 })).toBe('warn');
    expect(statusTone({ status: 502, failed: 1 })).toBe('bad');
  });

  test('pretty body parses JSON and leaves SSE raw', () => {
    expect(prettyBody('{"a":1}')).toEqual({ text: '{\n  "a": 1\n}', json: true, truncated: false });
    const sse = 'event: message_start\ndata: {"type":"message_start"}\n\n';
    expect(prettyBody(sse)).toEqual({ text: sse, json: false, truncated: false });
    expect(prettyBody('')).toEqual({ text: '', json: false, truncated: false });
  });
});
