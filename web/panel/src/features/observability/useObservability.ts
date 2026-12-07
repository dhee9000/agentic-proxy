/**
 * Data hook for the Observability page (agentic-proxy backend).
 *
 * Each section is fetched independently so one unavailable endpoint (404 on a
 * stock backend) does not blank the others. ClickHouse status refreshes every
 * 10s while the page is mounted.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useInterval } from '@/hooks/useInterval';
import { isAgenticNotFound } from '@/services/api/agenticQuota';
import {
  agenticObservabilityApi,
  type AgenticClickHouseStatus,
  type AgenticRoutingPlan,
  type AgenticSessionsResponse,
} from '@/services/api/agenticObservability';

export const CLICKHOUSE_REFRESH_MS = 10_000;
export const ROUTING_PROVIDERS = ['claude', 'codex'] as const;
export type RoutingProvider = (typeof ROUTING_PROVIDERS)[number];

export interface SectionState<T> {
  /** null until the first probe answers; false means the endpoint is absent. */
  available: boolean | null;
  loading: boolean;
  error: string;
  data: T | null;
  updatedAt: number;
}

const initialSection = <T,>(): SectionState<T> => ({
  available: null,
  loading: false,
  error: '',
  data: null,
  updatedAt: 0,
});

function useSection<T>(connected: boolean, fetcher: () => Promise<T>) {
  const [state, setState] = useState<SectionState<T>>(initialSection<T>);
  const requestRef = useRef(0);

  const reload = useCallback(async () => {
    if (!connected) {
      setState(initialSection<T>());
      return;
    }
    const requestId = ++requestRef.current;
    const isCurrent = () => requestId === requestRef.current;
    setState((prev) => ({ ...prev, loading: true }));
    try {
      const data = await fetcher();
      if (!isCurrent()) return;
      setState({ available: true, loading: false, error: '', data, updatedAt: Date.now() });
    } catch (err: unknown) {
      if (!isCurrent()) return;
      if (isAgenticNotFound(err)) {
        setState({ available: false, loading: false, error: '', data: null, updatedAt: Date.now() });
        return;
      }
      setState((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err.message : String(err),
      }));
    }
  }, [connected, fetcher]);

  return [state, reload] as const;
}

/** Empty bodies and legacy backends surface as a disabled sink, not an error. */
function normalizeClickHouse(raw: AgenticClickHouseStatus | string | null | undefined): AgenticClickHouseStatus {
  if (!raw || typeof raw !== 'object') return { enabled: false };
  if (typeof raw.enabled === 'boolean') return raw;
  // Older builds omit `enabled`; the presence of sink stats implies on.
  return { ...raw, enabled: !!raw.sink };
}

const fetchClickHouse = () =>
  agenticObservabilityApi.clickhouseStatus().then(normalizeClickHouse);
const fetchSessions = () => agenticObservabilityApi.sessions();
const fetchRouting = () =>
  Promise.all(
    ROUTING_PROVIDERS.map((provider) =>
      agenticObservabilityApi.routingPlan(provider).then((plan) => [provider, plan] as const)
    )
  ).then((entries) => {
    const out: Partial<Record<RoutingProvider, AgenticRoutingPlan>> = {};
    entries.forEach(([provider, plan]) => {
      out[provider] = plan;
    });
    return out;
  });

export interface ObservabilityState {
  clickhouse: SectionState<AgenticClickHouseStatus>;
  sessions: SectionState<AgenticSessionsResponse>;
  routing: SectionState<Partial<Record<RoutingProvider, AgenticRoutingPlan>>>;
  replaying: boolean;
  refreshing: boolean;
  reloadAll: () => Promise<void>;
  replaySpool: () => Promise<void>;
}

export function useObservability(connected: boolean): ObservabilityState {
  const [clickhouse, reloadClickHouse] = useSection(connected, fetchClickHouse);
  const [sessions, reloadSessions] = useSection(connected, fetchSessions);
  const [routing, reloadRouting] = useSection(connected, fetchRouting);
  const [replaying, setReplaying] = useState(false);

  useEffect(() => {
    void reloadClickHouse();
    void reloadSessions();
    void reloadRouting();
  }, [reloadClickHouse, reloadSessions, reloadRouting]);

  useInterval(
    () => {
      void reloadClickHouse();
    },
    connected && clickhouse.available !== false ? CLICKHOUSE_REFRESH_MS : null
  );

  const reloadAll = useCallback(async () => {
    await Promise.all([reloadClickHouse(), reloadSessions(), reloadRouting()]);
  }, [reloadClickHouse, reloadSessions, reloadRouting]);

  const replaySpool = useCallback(async () => {
    if (!connected || replaying) return;
    setReplaying(true);
    try {
      await agenticObservabilityApi.clickhouseReplay();
    } finally {
      setReplaying(false);
      await reloadClickHouse();
    }
  }, [connected, replaying, reloadClickHouse]);

  return {
    clickhouse,
    sessions,
    routing,
    replaying,
    refreshing: clickhouse.loading || sessions.loading || routing.loading,
    reloadAll,
    replaySpool,
  };
}
