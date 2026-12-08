/** Formatting helpers for the Requests and Insights pages (agentic-proxy). */

import { maskIdentity } from '@/features/quota/pooled/mask';
import type { AgenticRequestRow } from '@/services/api/agenticRequests';

export { formatCompact, formatPercent } from '@/utils/agenticFormat';

export function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms <= 0) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
  return `${(ms / 60_000).toFixed(1)} min`;
}

export function formatClock(ms: number, locale?: string, withDate = false): string {
  const d = new Date(ms);
  if (withDate) {
    return d.toLocaleString(locale, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }
  return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function formatInt(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return Math.round(value).toLocaleString();
}

export type StatusTone = 'ok' | 'warn' | 'bad' | 'muted';

export function statusTone(row: Pick<AgenticRequestRow, 'status' | 'failed'>): StatusTone {
  if (row.status >= 500) return 'bad';
  if (row.status >= 400) return 'warn';
  if (row.failed) return 'bad';
  if (row.status >= 200 && row.status < 300) return 'ok';
  return 'muted';
}

/** Account label: email when known, else the credential id; masked unless allowed. */
export function accountLabel(row: Pick<AgenticRequestRow, 'auth_email' | 'auth_id' | 'auth_index'>, showEmails: boolean): string {
  const raw = row.auth_email || row.auth_id || row.auth_index || '';
  if (!raw) return '—';
  return showEmails ? raw : maskIdentity(raw);
}

/** Short key label from the stored hash (16 hex chars). */
export function keyLabel(hash: string): string {
  if (!hash) return '—';
  return hash.slice(0, 8);
}

/**
 * USD estimate. Per-request costs are cents or less, so small values keep
 * four decimals; totals round to cents and large totals to whole dollars.
 */
export function formatUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  const sign = value < 0 ? '−' : '';
  if (abs === 0) return '$0.00';
  if (abs < 0.01) return `${sign}$${abs.toFixed(4)}`;
  if (abs < 1) return `${sign}$${abs.toFixed(3)}`;
  if (abs < 1000) return `${sign}$${abs.toFixed(2)}`;
  return `${sign}$${Math.round(abs).toLocaleString()}`;
}

/** Cost of one archived row, or null when the hub did not price it. */
export function rowCost(row: Pick<AgenticRequestRow, 'cost_usd' | 'priced'>): number | null {
  if (!row.priced || typeof row.cost_usd !== 'number') return null;
  return row.cost_usd;
}

/** Percent change between periods; null when there is no baseline. */
export function deltaRatio(current: number, previous: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous <= 0) return null;
  return (current - previous) / previous;
}

export function formatDelta(ratio: number | null): string {
  if (ratio === null) return '—';
  const pct = Math.round(ratio * 100);
  if (pct === 0) return '0%';
  return `${pct > 0 ? '+' : '−'}${Math.abs(pct)}%`;
}

export interface PrettyBody {
  text: string;
  json: boolean;
  truncated: boolean;
}

const DISPLAY_LIMIT = 512 * 1024;

/** Pretty-prints JSON bodies; anything else (SSE, text) is shown raw. */
export function prettyBody(raw: string | null | undefined): PrettyBody {
  if (!raw) return { text: '', json: false, truncated: false };
  const truncated = raw.length > DISPLAY_LIMIT;
  const source = truncated ? raw.slice(0, DISPLAY_LIMIT) : raw;
  const trimmed = source.trim();
  if (!truncated && (trimmed.startsWith('{') || trimmed.startsWith('['))) {
    try {
      return { text: JSON.stringify(JSON.parse(trimmed), null, 2), json: true, truncated: false };
    } catch {
      /* fall through to raw */
    }
  }
  return { text: source, json: false, truncated };
}

export function formatBytesShort(length: number): string {
  if (length < 1024) return `${length} B`;
  if (length < 1024 * 1024) return `${(length / 1024).toFixed(1)} KB`;
  return `${(length / (1024 * 1024)).toFixed(2)} MB`;
}
