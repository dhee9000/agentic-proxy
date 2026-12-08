/**
 * Pure helpers for the Costs page: the stacked burn series, cumulative spend,
 * and burn projections. Kept free of React so tests can exercise them.
 */

import {
  parseClickHouseTime,
  type AgenticCostSeriesRow,
  type BurnWindow,
  type CostDimension,
  type CostGroup,
} from '@/services/api/agenticRequests';
import { MAX_SERIES, OTHER_KEY } from '@/features/insights/palette';

/** Chart groups and breakdown tabs in display order. */
export const COST_GROUPS: readonly CostGroup[] = ['model', 'client', 'key', 'auth'];
export const COST_DIMENSIONS: readonly CostDimension[] = ['model', 'client', 'key', 'auth', 'provider'];

/** Rows archived without a value for the group (failed before routing, no key). */
export const UNKNOWN_KEY = '\u0000unknown';

export interface CostStack {
  buckets: number[];
  keys: string[];
  /** values[keyIndex][bucketIndex] in USD. */
  values: number[][];
  totals: number[];
  /** Running total of `totals`, so the last entry is the window's spend. */
  cumulative: number[];
}

export function buildCostStack(rows: AgenticCostSeriesRow[], bucketSeconds: number, fromMs: number, toMs: number): CostStack {
  const bucketMs = bucketSeconds * 1000;
  const start = Math.floor(fromMs / bucketMs) * bucketMs;
  const buckets: number[] = [];
  for (let t = start; t <= toMs; t += bucketMs) buckets.push(t);
  const index = new Map<number, number>();
  buckets.forEach((t, i) => index.set(t, i));

  const perKey = new Map<string, number>();
  rows.forEach((row) => {
    const key = row.key || UNKNOWN_KEY;
    perKey.set(key, (perKey.get(key) ?? 0) + row.usd);
  });
  const ranked = [...perKey.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([key]) => key);
  const keys = ranked.slice(0, MAX_SERIES);
  if (ranked.length > MAX_SERIES) keys.push(OTHER_KEY);
  const slot = new Map<string, number>();
  ranked.forEach((key, i) => slot.set(key, i < MAX_SERIES ? i : keys.length - 1));

  const values = keys.map(() => buckets.map(() => 0));
  rows.forEach((row) => {
    const t = parseClickHouseTime(row.bucket);
    if (t === null) return;
    const bi = index.get(Math.floor(t / bucketMs) * bucketMs);
    const ki = slot.get(row.key || UNKNOWN_KEY);
    if (bi === undefined || ki === undefined) return;
    values[ki][bi] += row.usd;
  });
  const totals = buckets.map((_, bi) => values.reduce((sum, series) => sum + series[bi], 0));
  const cumulative: number[] = [];
  totals.reduce((sum, v) => {
    const next = sum + v;
    cumulative.push(next);
    return next;
  }, 0);
  return { buckets, keys, values, totals, cumulative };
}

/** Rounds an axis maximum up to 1, 2 or 5 times a power of ten. */
export function niceMax(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalised = value / magnitude;
  const step = normalised <= 1 ? 1 : normalised <= 2 ? 2 : normalised <= 5 ? 5 : 10;
  return step * magnitude;
}

export const BURN_WINDOWS: readonly BurnWindow[] = ['5m0s', '15m0s', '1h0m0s'];
export const DEFAULT_BURN_WINDOW: BurnWindow = '15m0s';

/** Straight-line projection of an hourly burn rate. */
export function projectSpend(usdPerHour: number): { perDay: number; per30Days: number } {
  const perHour = Number.isFinite(usdPerHour) && usdPerHour > 0 ? usdPerHour : 0;
  return { perDay: perHour * 24, per30Days: perHour * 24 * 30 };
}

/** Cost per request, or null without requests. */
export function perRequest(usd: number, requests: number): number | null {
  if (!Number.isFinite(usd) || !Number.isFinite(requests) || requests <= 0) return null;
  return usd / requests;
}
