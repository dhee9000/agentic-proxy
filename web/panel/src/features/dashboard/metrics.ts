/**
 * Pure helpers behind the dashboard KPIs, quota strip and live table.
 * Kept free of React so they can be unit-tested directly.
 */

import type { AgenticAccount, AgenticWindow } from '@/services/api/agenticQuota';
import { parseAgenticTime } from '@/services/api/agenticQuota';
import type { AgenticSession } from '@/services/api/agenticObservability';
import type { UsageTrendPoint } from '@/services/api/dashboardUsage';

/** Relative change in percent; null when there is no prior value to compare. */
export function deltaPercent(current: number, previous: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous <= 0) return null;
  return ((current - previous) / previous) * 100;
}

/** Deltas inside this band are normal variation and stay uncoloured. */
export const DELTA_NOTABLE_PERCENT = 25;

export function formatDelta(delta: number | null): string {
  if (delta === null) return '';
  const rounded = Math.abs(delta) >= 100 ? Math.round(delta) : Number(delta.toFixed(1));
  return `${rounded > 0 ? '+' : ''}${rounded}%`;
}

/** Cache rate = cache read / (cache read + fresh input), as 0–100; null without input. */
export function cacheRate(cacheRead: number, input: number): number | null {
  const base = cacheRead + input;
  if (base <= 0) return null;
  return (cacheRead / base) * 100;
}

export type CredentialState = 'serving' | 'blocked' | 'disabled';

export interface CredentialCounts {
  serving: number;
  blocked: number;
  disabled: number;
  total: number;
}

/** A credential is blocked when any quota window is exhausted or the last poll failed. */
export function credentialState(account: AgenticAccount): CredentialState {
  if (account.disabled) return 'disabled';
  const exhausted = (account.windows ?? []).some((w) => w.used_percent >= 100);
  return exhausted ? 'blocked' : 'serving';
}

export function countCredentials(accounts: AgenticAccount[]): CredentialCounts {
  const counts: CredentialCounts = { serving: 0, blocked: 0, disabled: 0, total: accounts.length };
  for (const account of accounts) counts[credentialState(account)] += 1;
  return counts;
}

export interface QuotaWindowView {
  usedPercent: number;
  resetsAtMs: number | null;
}

/** Picks the first window of a kind, ignoring per-model sub-windows. */
export function pickWindow(windows: AgenticWindow[] | undefined, kind: AgenticWindow['kind']): QuotaWindowView | null {
  const found = (windows ?? []).find((w) => w.kind === kind && !w.model) ?? (windows ?? []).find((w) => w.kind === kind);
  if (!found) return null;
  return {
    usedPercent: Math.max(0, Math.min(100, Number(found.used_percent) || 0)),
    resetsAtMs: parseAgenticTime(found.resets_at),
  };
}

/** Subscription credentials carry rolling windows; metered keys only credits. */
export function isSubscriptionAccount(account: AgenticAccount): boolean {
  return (account.windows ?? []).some((w) => w.kind === 'session' || w.kind === 'weekly');
}

export const LIVE_WINDOW_MS = 15 * 60 * 1000;

/** Sessions seen within the live window, most recent first. */
export function liveSessions(sessions: AgenticSession[] | null | undefined, nowMs: number): AgenticSession[] {
  if (!sessions) return [];
  return sessions
    .map((s) => ({ s, seen: parseAgenticTime(s.last_seen) ?? 0 }))
    .filter(({ seen }) => seen > 0 && nowMs - seen <= LIVE_WINDOW_MS)
    .sort((a, b) => b.seen - a.seen)
    .map(({ s }) => s);
}

export interface SharePercent {
  name: string;
  value: number;
  percent: number;
}

export function sharePercents(rows: Array<{ name: string; value: number }>): SharePercent[] {
  const total = rows.reduce((sum, r) => sum + Math.max(0, r.value), 0);
  return rows.map((r) => ({
    name: r.name,
    value: r.value,
    percent: total > 0 ? (Math.max(0, r.value) / total) * 100 : 0,
  }));
}

/** Short "2h 05m" style time left; "now" once the instant has passed. */
export function formatTimeLeft(targetMs: number | null, nowMs: number): string {
  if (targetMs === null) return '—';
  const delta = targetMs - nowMs;
  if (delta <= 0) return 'now';
  const minutes = Math.round(delta / 60000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${String(mins).padStart(2, '0')}m`;
  return `${Math.max(1, mins)}m`;
}

/** Per-bucket tokens for one Models/Clients row; request counts when unattributed. */
export function rowSeries(trend: UsageTrendPoint[], tab: 'models' | 'clients', name: string): number[] {
  return trend.map((point) => {
    const source = tab === 'models' ? point.models : point.clients;
    if (source && name in source) return source[name];
    if (tab === 'models' && name in point.tokens) return point.tokens[name];
    return source ? 0 : point.requests;
  });
}
