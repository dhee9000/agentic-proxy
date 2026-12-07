/**
 * Period selection shared by the Requests and Insights pages (agentic-proxy).
 * Presets map to the hub's `period` shorthand; "custom" sends explicit
 * from/to instants taken from two datetime-local inputs.
 */

import type { PeriodPreset, PeriodSelection } from '@/services/api/agenticRequests';

export const PERIOD_PRESETS: readonly PeriodPreset[] = ['1h', '24h', '7d', 'custom'];

export const PRESET_MS: Record<Exclude<PeriodPreset, 'custom'>, number> = {
  '1h': 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
};

export const DEFAULT_PERIOD: PeriodSelection = { preset: '24h' };

/** Resolves the selection to a concrete [from, to] in epoch ms. */
export function periodRange(period: PeriodSelection, nowMs: number): { fromMs: number; toMs: number } {
  if (period.preset === 'custom') {
    const fromMs = period.from ? Date.parse(period.from) : NaN;
    const toMs = period.to ? Date.parse(period.to) : NaN;
    if (Number.isFinite(fromMs) && Number.isFinite(toMs) && fromMs < toMs) return { fromMs, toMs };
    return { fromMs: nowMs - PRESET_MS['24h'], toMs: nowMs };
  }
  return { fromMs: nowMs - PRESET_MS[period.preset], toMs: nowMs };
}

/** A custom period is only sent once both ends are valid and ordered. */
export function isPeriodReady(period: PeriodSelection): boolean {
  if (period.preset !== 'custom') return true;
  const fromMs = period.from ? Date.parse(period.from) : NaN;
  const toMs = period.to ? Date.parse(period.to) : NaN;
  return Number.isFinite(fromMs) && Number.isFinite(toMs) && fromMs < toMs;
}

/** datetime-local inputs produce "YYYY-MM-DDTHH:mm" in local time; the hub wants an instant. */
export function localInputToIso(value: string): string | undefined {
  if (!value) return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

export function isoToLocalInput(value?: string): string {
  if (!value) return '';
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Stable key for a selection, used to decide when to refetch. */
export function periodKey(period: PeriodSelection): string {
  return period.preset === 'custom' ? `custom:${period.from ?? ''}:${period.to ?? ''}` : period.preset;
}
