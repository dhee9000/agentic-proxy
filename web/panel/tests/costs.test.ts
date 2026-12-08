import { describe, expect, test } from 'bun:test';
import { buildCostStack, niceMax, perRequest, projectSpend, UNKNOWN_KEY } from '../src/features/costs/stack';
import { archiveKeyHash } from '../src/features/costs/useKeyNames';
import { formatUsd, rowCost } from '../src/features/requests/format';
import { OTHER_KEY } from '../src/features/insights/palette';

describe('formatUsd', () => {
  test('keeps precision where it matters', () => {
    expect(formatUsd(0)).toBe('$0.00');
    expect(formatUsd(0.00042)).toBe('$0.0004');
    expect(formatUsd(0.0376)).toBe('$0.038');
    expect(formatUsd(12.345)).toBe('$12.35');
    expect(formatUsd(1234.5)).toBe('$1,235');
    expect(formatUsd(null)).toBe('—');
    expect(formatUsd(Number.NaN)).toBe('—');
  });

  test('rowCost reads the hub annotation', () => {
    expect(rowCost({ cost_usd: 0.5, priced: 1 })).toBe(0.5);
    expect(rowCost({ cost_usd: 0, priced: 0 })).toBeNull();
    expect(rowCost({})).toBeNull();
  });
});

describe('buildCostStack', () => {
  const from = Date.UTC(2026, 11, 7, 11, 0);
  const to = Date.UTC(2026, 11, 7, 11, 20);

  test('aligns buckets, ranks keys by spend and accumulates', () => {
    const stack = buildCostStack(
      [
        { bucket: '2026-12-07 11:00:00.000', key: 'claude-code', usd: 1, requests: 2, tokens: 10, unpriced_requests: 0 },
        { bucket: '2026-12-07 11:00:00.000', key: 'cursor', usd: 3, requests: 1, tokens: 10, unpriced_requests: 0 },
        { bucket: '2026-12-07 11:10:00.000', key: 'claude-code', usd: 2, requests: 2, tokens: 10, unpriced_requests: 0 },
        { bucket: '2026-12-07 11:15:00.000', key: '', usd: 0.5, requests: 1, tokens: 1, unpriced_requests: 0 },
      ],
      300,
      from,
      to
    );
    expect(stack.buckets).toHaveLength(5);
    // claude-code and cursor both total 3 USD; ties fall back to name order.
    expect(stack.keys).toEqual(['claude-code', 'cursor', UNKNOWN_KEY]);
    expect(stack.totals).toEqual([4, 0, 2, 0.5, 0]);
    expect(stack.cumulative).toEqual([4, 4, 6, 6.5, 6.5]);
    expect(stack.values[0]).toEqual([1, 0, 2, 0, 0]);
    expect(stack.values[1]).toEqual([3, 0, 0, 0, 0]);
  });

  test('folds keys past the palette into Other', () => {
    const rows = Array.from({ length: 8 }, (_, i) => ({
      bucket: '2026-12-07 11:00:00.000',
      key: `k${i}`,
      usd: 8 - i,
      requests: 1,
      tokens: 1,
      unpriced_requests: 0,
    }));
    const stack = buildCostStack(rows, 300, from, to);
    expect(stack.keys).toHaveLength(7);
    expect(stack.keys[6]).toBe(OTHER_KEY);
    // k6 (2) and k7 (1) fold together.
    expect(stack.values[6][0]).toBe(3);
  });
});

describe('burn maths', () => {
  test('niceMax snaps to 1/2/5 steps', () => {
    expect(niceMax(0)).toBe(1);
    expect(niceMax(0.37)).toBe(0.5);
    expect(niceMax(1.3)).toBe(2);
    expect(niceMax(42)).toBe(50);
  });

  test('projectSpend extrapolates an hourly rate', () => {
    expect(projectSpend(1.5)).toEqual({ perDay: 36, per30Days: 1080 });
    expect(projectSpend(Number.NaN)).toEqual({ perDay: 0, per30Days: 0 });
  });

  test('perRequest guards empty denominators', () => {
    expect(perRequest(10, 4)).toBe(2.5);
    expect(perRequest(10, 0)).toBeNull();
  });
});

describe('archiveKeyHash', () => {
  test('matches the hub: first 8 bytes of sha256, hex', () => {
    // sha256("abc") = ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad
    expect(archiveKeyHash('abc')).toBe('ba7816bf8f01cfea');
    expect(archiveKeyHash('  abc ')).toBe('ba7816bf8f01cfea');
  });
});
