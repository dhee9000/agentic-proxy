import { describe, expect, test } from 'bun:test';
import {
  cacheRate,
  countCredentials,
  credentialState,
  deltaPercent,
  formatDelta,
  formatTimeLeft,
  isSubscriptionAccount,
  liveSessions,
  pickWindow,
  rowSeries,
  sharePercents,
} from '../src/features/dashboard/metrics';
import type { AgenticAccount } from '../src/services/api/agenticQuota';
import type { AgenticSession } from '../src/services/api/agenticObservability';

const account = (overrides: Partial<AgenticAccount>): AgenticAccount => ({
  auth_id: 'a',
  auth_index: '1',
  provider: 'claude',
  disabled: false,
  windows: [],
  observed_at: '2026-12-07T10:00:00Z',
  ...overrides,
});

describe('deltas', () => {
  test('relative change, null without a prior value', () => {
    expect(deltaPercent(150, 100)).toBe(50);
    expect(deltaPercent(50, 100)).toBe(-50);
    expect(deltaPercent(10, 0)).toBeNull();
  });

  test('formats as a signed percentage without arrow glyphs', () => {
    expect(formatDelta(12.34)).toBe('+12.3%');
    expect(formatDelta(-5.5)).toBe('-5.5%');
    expect(formatDelta(469.2)).toBe('+469%');
    expect(formatDelta(null)).toBe('');
  });
});

describe('cache rate', () => {
  test('cache read over cache read plus fresh input', () => {
    expect(cacheRate(300, 100)).toBe(75);
    expect(cacheRate(0, 0)).toBeNull();
  });
});

describe('credentials', () => {
  test('state follows disabled flag and exhausted windows', () => {
    expect(credentialState(account({ disabled: true }))).toBe('disabled');
    expect(
      credentialState(
        account({
          windows: [
            { id: 's', kind: 'session', used_percent: 100, observed_at: '', source: 'poll' },
          ],
        })
      )
    ).toBe('blocked');
    expect(
      credentialState(
        account({
          windows: [{ id: 's', kind: 'session', used_percent: 40, observed_at: '', source: 'poll' }],
        })
      )
    ).toBe('serving');
  });

  test('counts serving, blocked and disabled', () => {
    const counts = countCredentials([
      account({ auth_id: 'a' }),
      account({ auth_id: 'b', disabled: true }),
      account({
        auth_id: 'c',
        windows: [{ id: 'w', kind: 'weekly', used_percent: 100, observed_at: '', source: 'poll' }],
      }),
    ]);
    expect(counts).toEqual({ serving: 1, blocked: 1, disabled: 1, total: 3 });
  });

  test('subscription accounts carry session or weekly windows', () => {
    expect(isSubscriptionAccount(account({}))).toBe(false);
    expect(
      isSubscriptionAccount(
        account({
          windows: [{ id: 'w', kind: 'weekly', used_percent: 1, observed_at: '', source: 'poll' }],
        })
      )
    ).toBe(true);
  });

  test('picks the account-wide window over a per-model one and clamps usage', () => {
    const view = pickWindow(
      [
        { id: 'm', kind: 'session', used_percent: 10, observed_at: '', source: 'poll', model: 'opus' },
        {
          id: 's',
          kind: 'session',
          used_percent: 120,
          observed_at: '',
          source: 'poll',
          resets_at: '2026-12-07T12:00:00Z',
        },
      ],
      'session'
    );
    expect(view?.usedPercent).toBe(100);
    expect(view?.resetsAtMs).toBe(Date.parse('2026-12-07T12:00:00Z'));
    expect(pickWindow([], 'weekly')).toBeNull();
  });
});

describe('live sessions and shares', () => {
  const session = (id: string, lastSeen: string): AgenticSession => ({
    session_id: id,
    provider: 'claude',
    model: 'claude-fable-5-1',
    auth_id: 'a',
    auth_switches: 0,
    requests: 1,
    failures: 0,
    input_tokens: 1,
    output_tokens: 1,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
    cache_hit_ratio: 0,
    first_seen: lastSeen,
    last_seen: lastSeen,
    last_latency_ms: 0,
    last_ttft_ms: 0,
  });

  test('keeps only sessions seen in the last 15 minutes, newest first', () => {
    const now = Date.parse('2026-12-07T10:00:00Z');
    const rows = liveSessions(
      [
        session('old', '2026-12-07T09:30:00Z'),
        session('a', '2026-12-07T09:50:00Z'),
        session('b', '2026-12-07T09:58:00Z'),
      ],
      now
    );
    expect(rows.map((s) => s.session_id)).toEqual(['b', 'a']);
    expect(liveSessions(null, now)).toEqual([]);
  });

  test('share percents sum over the rows', () => {
    const rows = sharePercents([
      { name: 'a', value: 75 },
      { name: 'b', value: 25 },
    ]);
    expect(rows.map((r) => r.percent)).toEqual([75, 25]);
    expect(sharePercents([{ name: 'a', value: 0 }])[0].percent).toBe(0);
  });

  test('time left is short and never negative', () => {
    const now = Date.parse('2026-12-07T10:00:00Z');
    expect(formatTimeLeft(now + 2 * 3600_000 + 5 * 60_000, now)).toBe('2h 05m');
    expect(formatTimeLeft(now + 3 * 86400_000, now)).toBe('3d 0h');
    expect(formatTimeLeft(now + 30_000, now)).toBe('1m');
    expect(formatTimeLeft(now - 1, now)).toBe('now');
    expect(formatTimeLeft(null, now)).toBe('—');
  });
});

describe('row sparklines', () => {
  test('use per-row tokens when attributed and request counts otherwise', () => {
    const trend = [
      {
        at: 'a',
        requests: 5,
        failed: 0,
        tokens: { m1: 10, other: 3 },
        models: { m1: 10, m2: 3 },
        clients: { c1: 13 },
      },
      { at: 'b', requests: 7, failed: 1, tokens: { m1: 0, other: 8 }, models: { m2: 8 }, clients: { c1: 8 } },
      { at: 'c', requests: 2, failed: 0, tokens: { m1: 4 } },
    ];
    expect(rowSeries(trend, 'models', 'm2')).toEqual([3, 8, 2]);
    expect(rowSeries(trend, 'models', 'm1')).toEqual([10, 0, 4]);
    expect(rowSeries(trend, 'clients', 'c1')).toEqual([13, 8, 2]);
  });
});
