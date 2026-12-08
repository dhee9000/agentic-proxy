/**
 * agentic-proxy request archive API (fork addition).
 *
 * Wraps GET /v8/management/agentic/clickhouse/query/:name, the hub's
 * allowlist of named, parameterised ClickHouse queries. The browser never
 * sends SQL; it sends filters and the hub binds them as query parameters.
 * A disabled sink answers {"enabled": false}; an unreachable ClickHouse is a
 * 503 with `error: "clickhouse_unavailable"`.
 */

import { apiClient } from './client';

export type PeriodPreset = '1h' | '24h' | '7d' | 'custom';

export interface PeriodSelection {
  preset: PeriodPreset;
  /** ISO instants; only read when preset is "custom". */
  from?: string;
  to?: string;
}

export interface RequestFilters {
  model?: string;
  provider?: string;
  /** auth_id or auth_email. */
  auth?: string;
  /** api_key_hash prefix as stored. */
  key?: string;
  client?: string;
  status?: '' | '2xx' | '4xx' | '5xx' | 'failed' | 'ok';
  session?: string;
}

export interface AgenticRequestRow {
  ts: string;
  request_id: string;
  method: string;
  path: string;
  client: string;
  api_key_hash: string;
  session_id: string;
  provider: string;
  model: string;
  alias: string;
  response_model: string;
  auth_id: string;
  auth_index: string;
  auth_email: string;
  transport: string;
  status: number;
  upstream_status: number;
  failed: number;
  failure_code: string;
  latency_ms: number;
  ttft_ms: number;
  input_tokens: number;
  output_tokens: number;
  reasoning_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  total_tokens: number;
  usage_joined: number;
  /** List-price estimate computed by the hub; 0 when the model is unpriced. */
  cost_usd?: number;
  /** 1 when the model was found in the price table. */
  priced?: number;
}

export interface AgenticUpstreamExchange {
  request: string;
  response: string;
  status: number;
}

export interface AgenticRequestDetail extends AgenticRequestRow {
  client_ip: string;
  user_agent: string;
  parent_session_id: string;
  error: string;
  request_headers: string;
  request_body: string;
  response_headers: string;
  response_body: string;
  quota_signals: string;
  upstream: AgenticUpstreamExchange[];
}

export interface AgenticQueryDisabled {
  enabled: false;
}

interface AgenticQueryEnvelope {
  enabled: true;
  from: string;
  to: string;
}

export interface AgenticRequestsResponse extends AgenticQueryEnvelope {
  rows: AgenticRequestRow[];
  next_cursor?: string;
}

export interface AgenticRequestResponse extends AgenticQueryEnvelope {
  row: AgenticRequestDetail;
}

export interface AgenticInsightsTotals {
  requests: number;
  succeeded: number;
  failed_requests: number;
  input_tokens: number;
  output_tokens: number;
  reasoning_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  total_tokens: number;
  latency_p50: number | null;
  latency_p95: number | null;
  ttft_p50: number | null;
}

export interface AgenticInsightsSummary extends AgenticQueryEnvelope {
  current: AgenticInsightsTotals;
  previous: AgenticInsightsTotals;
  previous_from: string;
}

export interface AgenticSeriesRow {
  bucket: string;
  model: string;
  tokens: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  requests: number;
}

export interface AgenticInsightsSeries extends AgenticQueryEnvelope {
  bucket_seconds: number;
  rows: AgenticSeriesRow[];
}

export type BreakdownDimension = 'model' | 'provider' | 'client' | 'key' | 'status';

export interface AgenticBreakdownRow {
  key: string;
  tokens: number;
  requests: number;
  failed_requests: number;
  prev_tokens: number;
  prev_requests: number;
  latency_p95: number | null;
  share: number;
}

export interface AgenticInsightsBreakdown extends AgenticQueryEnvelope {
  by: BreakdownDimension;
  total_tokens: number;
  rows: AgenticBreakdownRow[];
}

export interface AgenticFailureRow {
  model: string;
  provider: string;
  cause: string;
  count: number;
  total: number;
  sample: string;
  rate: number;
}

export interface AgenticInsightsFailures extends AgenticQueryEnvelope {
  rows: AgenticFailureRow[];
}

/* ---------- costs ---------- */

export interface AgenticCostTotals {
  total_usd: number;
  requests: number;
  priced_requests: number;
  unpriced_requests: number;
  tokens: number;
}

export interface AgenticBurnRate {
  usd: number;
  usd_per_hour: number;
  requests: number;
  /** Seconds the rate was measured over (clipped to the window). */
  seconds: number;
}

/** Trailing windows the hub reports burn for, keyed by Go duration strings. */
export type BurnWindow = '5m0s' | '15m0s' | '1h0m0s';

export interface AgenticCostsSummary extends AgenticQueryEnvelope {
  current: AgenticCostTotals;
  previous: AgenticCostTotals;
  previous_from: string;
  pricing_as_of: string;
  unpriced_models: { model: string; requests: number }[];
  burn: Record<BurnWindow, AgenticBurnRate>;
}

export type CostGroup = 'model' | 'client' | 'key' | 'auth';
export type CostDimension = CostGroup | 'provider';

export interface AgenticCostSeriesRow {
  bucket: string;
  key: string;
  usd: number;
  requests: number;
  tokens: number;
  unpriced_requests: number;
}

export interface AgenticCostsSeries extends AgenticQueryEnvelope {
  bucket_seconds: number;
  group: CostGroup;
  rows: AgenticCostSeriesRow[];
}

export interface AgenticCostBreakdownRow {
  key: string;
  usd: number;
  requests: number;
  tokens: number;
  unpriced_requests: number;
  models: number;
  share: number;
}

export interface AgenticCostsBreakdown extends AgenticQueryEnvelope {
  by: CostDimension;
  total_usd: number;
  rows: AgenticCostBreakdownRow[];
}

export interface AgenticPriceRow {
  model: string;
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
  origin?: 'default' | 'config';
}

export interface AgenticPricing {
  as_of: string;
  source: string;
  rows: AgenticPriceRow[];
}

export type QueryResult<T> = T | AgenticQueryDisabled;

export function isQueryDisabled<T>(value: QueryResult<T> | string | null | undefined): value is AgenticQueryDisabled {
  return !!value && typeof value === 'object' && (value as { enabled?: unknown }).enabled === false;
}

/** True for the 503 the hub returns when ClickHouse cannot be reached. */
export function isClickHouseUnavailable(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const status = (error as { status?: unknown }).status;
  const code = (error as { apiCode?: unknown }).apiCode;
  return status === 503 || code === 'clickhouse_unavailable';
}

/** Period presets map to the hub's `period` shorthand; custom sends from/to. */
export function periodParams(period: PeriodSelection): Record<string, string> {
  if (period.preset === 'custom' && period.from && period.to) {
    return { from: period.from, to: period.to };
  }
  return { period: period.preset === 'custom' ? '24h' : period.preset };
}

export function filterParams(filters: RequestFilters): Record<string, string> {
  const out: Record<string, string> = {};
  (Object.keys(filters) as (keyof RequestFilters)[]).forEach((key) => {
    const value = filters[key]?.trim();
    if (value) out[key] = value;
  });
  return out;
}

export function buildQueryString(parts: Record<string, string | number | undefined>[]): string {
  const params = new URLSearchParams();
  parts.forEach((part) => {
    Object.entries(part).forEach(([key, value]) => {
      if (value === undefined || value === '') return;
      params.set(key, String(value));
    });
  });
  const text = params.toString();
  return text ? `?${text}` : '';
}

/** ClickHouse renders DateTime64 as "2026-12-07 13:21:45.331" in UTC. */
export function parseClickHouseTime(value?: string | null): number | null {
  if (!value) return null;
  const normalised = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  const ms = Date.parse(normalised);
  return Number.isFinite(ms) ? ms : null;
}

const query = <T>(name: string, qs: string) =>
  apiClient.get<QueryResult<T>>(`/agentic/clickhouse/query/${name}${qs}`);

export const agenticRequestsApi = {
  requests: (period: PeriodSelection, filters: RequestFilters, limit: number, cursor?: string) =>
    query<AgenticRequestsResponse>(
      'requests',
      buildQueryString([periodParams(period), filterParams(filters), { limit, cursor }])
    ),

  request: (id: string) => query<AgenticRequestResponse>('request', buildQueryString([{ id }])),

  summary: (period: PeriodSelection, filters: RequestFilters = {}) =>
    query<AgenticInsightsSummary>('insights_summary', buildQueryString([periodParams(period), filterParams(filters)])),

  series: (period: PeriodSelection, filters: RequestFilters = {}) =>
    query<AgenticInsightsSeries>('insights_series', buildQueryString([periodParams(period), filterParams(filters)])),

  breakdown: (period: PeriodSelection, by: BreakdownDimension, filters: RequestFilters = {}) =>
    query<AgenticInsightsBreakdown>(
      'insights_breakdown',
      buildQueryString([periodParams(period), filterParams(filters), { by }])
    ),

  failures: (period: PeriodSelection, filters: RequestFilters = {}) =>
    query<AgenticInsightsFailures>('insights_failures', buildQueryString([periodParams(period), filterParams(filters)])),

  costsSummary: (period: PeriodSelection, filters: RequestFilters = {}) =>
    query<AgenticCostsSummary>('costs_summary', buildQueryString([periodParams(period), filterParams(filters)])),

  costsSeries: (period: PeriodSelection, group: CostGroup, filters: RequestFilters = {}) =>
    query<AgenticCostsSeries>('costs_series', buildQueryString([periodParams(period), filterParams(filters), { group }])),

  costsBreakdown: (period: PeriodSelection, by: CostDimension, filters: RequestFilters = {}) =>
    query<AgenticCostsBreakdown>('costs_breakdown', buildQueryString([periodParams(period), filterParams(filters), { by }])),

  /** The effective list-price table and the date its prices were checked. */
  pricing: () => apiClient.get<AgenticPricing>('/agentic/pricing'),
};
