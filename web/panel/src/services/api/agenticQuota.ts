/**
 * agentic-proxy quota API (fork addition).
 *
 * Talks to /v8/management/agentic/quota/* served by the agentic quota store.
 * A stock CLIProxyAPI backend answers 404 here; callers treat that as
 * "pooled view unavailable" and keep the per-account cards.
 */

import { apiClient } from './client';

export type AgenticWindowKind = 'session' | 'weekly' | 'monthly' | 'other';

export interface AgenticWindow {
  id: string;
  kind: AgenticWindowKind;
  label?: string;
  used_percent: number;
  resets_at?: string;
  window_seconds?: number;
  observed_at: string;
  source: 'header' | 'poll';
  model?: string;
}

export interface AgenticCredits {
  available: number;
  next_credit_id?: string;
  next_expires_at?: string;
  balance?: string;
}

export interface AgenticAccount {
  auth_id: string;
  auth_index: string;
  provider: string;
  email?: string;
  nickname?: string;
  plan?: string;
  disabled: boolean;
  windows: AgenticWindow[];
  credits?: AgenticCredits;
  observed_at: string;
  last_polled_at?: string;
  last_error?: string;
}

export interface AgenticAccountsResponse {
  generated_at: string;
  poll_interval: string;
  plan_weights?: Record<string, number> | null;
  accounts: AgenticAccount[];
}

export interface AgenticPoint {
  at: string;
  remaining: number;
}

export interface AgenticRefill {
  at: string;
  amount: number;
  auth_id: string;
  projected: boolean;
}

export interface AgenticAccountSeries {
  auth_id: string;
  nickname?: string;
  email?: string;
  plan?: string;
  weight: number;
  window_id: string;
  remaining: number;
  resets_at?: string;
  burn_per_hour: number;
  empty_at?: string;
  last_observed: string;
  recorded?: AgenticPoint[];
  projected?: AgenticPoint[];
}

export interface AgenticPoolKPIs {
  pool_empty_at?: string;
  first_empty_at?: string;
  first_empty_auth_id?: string;
  next_reset_at?: string;
  next_reset_auth_id?: string;
  next_reset_gain: number;
  burn_per_hour: number;
}

export interface AgenticPoolResponse {
  provider: string;
  kind: AgenticWindowKind;
  now: string;
  from: string;
  to: string;
  step: string;
  lookback: string;
  capacity: number;
  remaining: number;
  account_count: number;
  recorded: AgenticPoint[];
  projected: AgenticPoint[];
  refills: AgenticRefill[];
  kpis: AgenticPoolKPIs;
  accounts?: AgenticAccountSeries[];
}

export interface AgenticPoolParams {
  provider: string;
  kind?: 'weekly' | 'session';
  from?: Date;
  to?: Date;
  step?: string;
  lookback?: string;
  burn?: number;
  accounts?: boolean;
}

/** Go serialises zero time.Time as year 0001; treat anything before 2000 as absent. */
export function parseAgenticTime(value?: string | null): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || ms < Date.UTC(2000, 0, 1)) return null;
  return ms;
}

export function isAgenticNotFound(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const status = (error as { status?: unknown }).status;
  return status === 404;
}

export const agenticQuotaApi = {
  accounts: () => apiClient.get<AgenticAccountsResponse>('/agentic/quota/accounts'),

  pool: (params: AgenticPoolParams) => {
    const query = new URLSearchParams();
    query.set('provider', params.provider);
    if (params.kind) query.set('kind', params.kind);
    if (params.from) query.set('from', params.from.toISOString());
    if (params.to) query.set('to', params.to.toISOString());
    if (params.step) query.set('step', params.step);
    if (params.lookback) query.set('lookback', params.lookback);
    if (params.burn !== undefined) query.set('burn', String(params.burn));
    if (params.accounts) query.set('accounts', '1');
    return apiClient.get<AgenticPoolResponse>(`/agentic/quota/pool?${query.toString()}`);
  },

  refresh: (authIndex?: string) =>
    apiClient.post<{ status: string }>(
      authIndex
        ? `/agentic/quota/refresh?auth_index=${encodeURIComponent(authIndex)}`
        : '/agentic/quota/refresh'
    ),
};
