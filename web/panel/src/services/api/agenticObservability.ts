/**
 * agentic-proxy observability API (fork addition).
 *
 * Talks to the diagnostics endpoints under /v8/management/agentic/:
 * ClickHouse sink status, the per-session routing/cache audit, and the
 * soonest-reset-first routing plan. A stock CLIProxyAPI backend answers 404
 * on all of them; callers treat that as "unavailable".
 */

import { apiClient } from './client';

export interface AgenticClickHouseSink {
  healthy: boolean;
  queued: number;
  inserted: number;
  spooled: number;
  dropped: number;
  failed: number;
  spool_bytes: number;
  spool_files: number;
  last_flush?: string;
  last_error?: string;
}

export interface AgenticClickHouseStatus {
  enabled: boolean;
  url?: string;
  database?: string;
  bodies?: boolean;
  sink?: AgenticClickHouseSink;
  pending_rows?: number;
  pending_usage?: number;
}

export interface AgenticSession {
  session_id: string;
  provider: string;
  model: string;
  auth_id: string;
  auth_index?: string;
  auth_switches: number;
  requests: number;
  failures: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  cache_hit_ratio: number;
  first_seen: string;
  last_seen: string;
  last_latency_ms: number;
  last_ttft_ms: number;
}

export interface AgenticSessionsSummary {
  sessions: number;
  sessions_with_auth_switches: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  input_tokens: number;
  cache_hit_ratio: number;
}

export interface AgenticSessionsResponse {
  summary: AgenticSessionsSummary;
  sessions: AgenticSession[] | null;
}

export interface AgenticRoutingCandidate {
  rank: number;
  auth_id: string;
  auth_index?: string;
  email?: string;
  nickname?: string;
  disabled: boolean;
  available: boolean;
  known: boolean;
  exhausted: boolean;
  remaining: number;
  window_id?: string;
  reason: string;
  reset_at?: string;
  reset_in?: string;
}

export interface AgenticRoutingPlan {
  provider: string;
  model: string;
  now: string;
  strategy: string;
  headroom: number;
  candidates: AgenticRoutingCandidate[] | null;
}

export const agenticObservabilityApi = {
  clickhouseStatus: () => apiClient.get<AgenticClickHouseStatus | string>('/agentic/clickhouse/status'),

  clickhouseReplay: () =>
    apiClient.post<{ status: string; sink: AgenticClickHouseSink }>('/agentic/clickhouse/replay'),

  sessions: () => apiClient.get<AgenticSessionsResponse>('/agentic/sessions'),

  routingPlan: (provider: string) =>
    apiClient.get<AgenticRoutingPlan>(
      `/agentic/routing/plan?provider=${encodeURIComponent(provider)}`
    ),
};
