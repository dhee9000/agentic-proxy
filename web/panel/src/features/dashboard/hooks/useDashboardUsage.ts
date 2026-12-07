/**
 * Period-scoped usage, credential quota and live sessions for the dashboard
 * (agentic-proxy backend). Each source is fetched independently so a 404 on a
 * stock backend hides one section instead of blanking the page.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useInterval } from '@/hooks/useInterval';
import {
  agenticQuotaApi,
  isAgenticNotFound,
  type AgenticAccountsResponse,
} from '@/services/api/agenticQuota';
import {
  agenticObservabilityApi,
  type AgenticSessionsResponse,
} from '@/services/api/agenticObservability';
import {
  dashboardUsageApi,
  type DashboardPeriod,
  type UsageSummary,
} from '@/services/api/dashboardUsage';

export const DASHBOARD_REFRESH_MS = 30_000;
const PERIOD_STORAGE_KEY = 'agentic.dashboard.period';

export interface SourceState<T> {
  /** null until the first probe answers; false means the endpoint is absent. */
  available: boolean | null;
  loading: boolean;
  error: string;
  data: T | null;
}

const initialSource = <T,>(): SourceState<T> => ({
  available: null,
  loading: false,
  error: '',
  data: null,
});

function useSource<T>(connected: boolean, fetcher: () => Promise<T>) {
  const [state, setState] = useState<SourceState<T>>(initialSource<T>);
  const requestRef = useRef(0);

  const reload = useCallback(async () => {
    if (!connected) {
      setState(initialSource<T>());
      return;
    }
    const requestId = ++requestRef.current;
    setState((prev) => ({ ...prev, loading: true }));
    try {
      const data = await fetcher();
      if (requestId !== requestRef.current) return;
      setState({ available: true, loading: false, error: '', data });
    } catch (err: unknown) {
      if (requestId !== requestRef.current) return;
      if (isAgenticNotFound(err)) {
        setState({ available: false, loading: false, error: '', data: null });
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

function readStoredPeriod(): DashboardPeriod {
  try {
    const raw = localStorage.getItem(PERIOD_STORAGE_KEY);
    if (raw === 'today' || raw === '24h' || raw === '7d' || raw === '30d') return raw;
  } catch {
    /* storage unavailable */
  }
  return 'today';
}

/** Minutes east of UTC for the viewer, as the summary endpoint expects. */
export function viewerOffsetMinutes(): number {
  return -new Date().getTimezoneOffset();
}

export function useDashboardUsage(connected: boolean) {
  const [period, setPeriodState] = useState<DashboardPeriod>(readStoredPeriod);
  const [client, setClient] = useState<string>('');

  const setPeriod = useCallback((next: DashboardPeriod) => {
    setPeriodState(next);
    try {
      localStorage.setItem(PERIOD_STORAGE_KEY, next);
    } catch {
      /* ignore storage failures */
    }
  }, []);

  const fetchSummary = useCallback(
    () =>
      dashboardUsageApi.summary({
        period,
        offsetMinutes: viewerOffsetMinutes(),
        client: client || undefined,
      }),
    [period, client]
  );
  const fetchAccounts = useCallback(() => agenticQuotaApi.accounts(), []);
  const fetchSessions = useCallback(() => agenticObservabilityApi.sessions(), []);

  const [summary, reloadSummary] = useSource<UsageSummary>(connected, fetchSummary);
  const [accounts, reloadAccounts] = useSource<AgenticAccountsResponse>(connected, fetchAccounts);
  const [sessions, reloadSessions] = useSource<AgenticSessionsResponse>(connected, fetchSessions);

  useEffect(() => {
    void reloadSummary();
  }, [reloadSummary]);

  useEffect(() => {
    void reloadAccounts();
    void reloadSessions();
  }, [reloadAccounts, reloadSessions]);

  const reloadAll = useCallback(async () => {
    await Promise.allSettled([reloadSummary(), reloadAccounts(), reloadSessions()]);
  }, [reloadSummary, reloadAccounts, reloadSessions]);

  useInterval(() => void reloadAll(), connected ? DASHBOARD_REFRESH_MS : null);

  return {
    period,
    setPeriod,
    client,
    setClient,
    summary,
    accounts,
    sessions,
    reloadAll,
  };
}
