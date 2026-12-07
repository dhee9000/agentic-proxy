/**
 * agentic-proxy dashboard usage API (fork addition).
 *
 * Talks to /v8/management/agentic/usage/summary, an in-memory hourly aggregate
 * of requests and tokens by model and masked client key. A stock CLIProxyAPI
 * backend answers 404; the dashboard then falls back to the 200-minute
 * request buckets it always had.
 */

import { apiClient } from './client';

export type DashboardPeriod = 'today' | '24h' | '7d' | '30d';

export const DASHBOARD_PERIODS: readonly DashboardPeriod[] = ['today', '24h', '7d', '30d'];

export interface UsageCounters {
  requests: number;
  success: number;
  failed: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
}

export interface UsageShare extends UsageCounters {
  name: string;
}

export interface UsageTrendPoint {
  at: string;
  requests: number;
  failed: number;
  /** Tokens folded to the chart series (top models plus "other"). */
  tokens: Record<string, number>;
  /** Unfolded per-model and per-client tokens for row sparklines. */
  models?: Record<string, number>;
  clients?: Record<string, number>;
}

export interface UsageSummary {
  period: DashboardPeriod;
  from: string;
  to: string;
  previous_from: string;
  previous_to: string;
  bucket: 'hour' | 'day';
  totals: UsageCounters;
  previous: UsageCounters;
  models: UsageShare[];
  clients: UsageShare[];
  client_options: string[];
  series: string[] | null;
  trend: UsageTrendPoint[];
}

export interface UsageSummaryParams {
  period: DashboardPeriod;
  /** Viewer UTC offset in minutes east, for "today" and day boundaries. */
  offsetMinutes: number;
  client?: string;
}

export const dashboardUsageApi = {
  summary: (params: UsageSummaryParams) => {
    const query = new URLSearchParams();
    query.set('period', params.period);
    query.set('offset', String(Math.round(params.offsetMinutes)));
    if (params.client) query.set('client', params.client);
    return apiClient.get<UsageSummary>(`/agentic/usage/summary?${query.toString()}`);
  },
};
