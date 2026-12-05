/**
 * Data hook for the pooled quota dashboard (agentic-proxy backend).
 *
 * `available === false` means the backend answered 404 on the agentic
 * endpoints (stock CLIProxyAPI); the page then keeps the per-account cards
 * only. `null` means not probed yet.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  agenticQuotaApi,
  isAgenticNotFound,
  type AgenticAccount,
  type AgenticPoolResponse,
} from '@/services/api/agenticQuota';

export const POOL_PROVIDERS = ['claude', 'codex'] as const;
export type PoolProvider = (typeof POOL_PROVIDERS)[number];

export type ViewMode = 'remaining' | 'drain' | 'burn';
export type Lookback = '1h' | '3h' | '6h';
export type PoolKind = 'weekly' | 'session';

export interface PoolQuery {
  kind: PoolKind;
  lookback: Lookback;
  burn: number;
  /** Range anchor: `offsetDays` shifts the window by weeks; 0 is "today". */
  offsetDays: number;
  accounts: boolean;
  /** Client-side chart view; does not change the request. */
  viewMode: ViewMode;
}

export const DEFAULT_POOL_QUERY: PoolQuery = {
  kind: 'weekly',
  lookback: '3h',
  burn: 1,
  offsetDays: 0,
  accounts: false,
  viewMode: 'remaining',
};

const DAY_MS = 24 * 60 * 60 * 1000;
const RANGE_BACK_DAYS = 3;
const RANGE_FORWARD_DAYS = 10;

export function poolRange(nowMs: number, offsetDays: number): { from: Date; to: Date } {
  const anchor = nowMs + offsetDays * 7 * DAY_MS;
  return {
    from: new Date(anchor - RANGE_BACK_DAYS * DAY_MS),
    to: new Date(anchor + RANGE_FORWARD_DAYS * DAY_MS),
  };
}

export interface PooledQuotaState {
  available: boolean | null;
  loading: boolean;
  refreshing: boolean;
  error: string;
  accounts: AgenticAccount[];
  pools: Partial<Record<PoolProvider, AgenticPoolResponse>>;
  pollInterval: string;
  generatedAt: number;
  reload: () => Promise<void>;
  refreshAll: () => Promise<void>;
  refreshAccount: (authIndex: string) => Promise<void>;
}

export function usePooledQuota(connected: boolean, query: PoolQuery): PooledQuotaState {
  const [available, setAvailable] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [accounts, setAccounts] = useState<AgenticAccount[]>([]);
  const [pools, setPools] = useState<Partial<Record<PoolProvider, AgenticPoolResponse>>>({});
  const [pollInterval, setPollInterval] = useState('');
  const [generatedAt, setGeneratedAt] = useState(0);
  const requestRef = useRef(0);

  const rangeKey = useMemo(() => `${query.kind}|${query.lookback}|${query.burn}|${query.offsetDays}|${query.accounts}`, [query]);

  const reload = useCallback(async () => {
    if (!connected) {
      setAvailable(null);
      setAccounts([]);
      setPools({});
      return;
    }
    const requestId = ++requestRef.current;
    const isCurrent = () => requestId === requestRef.current;
    setLoading(true);
    setError('');
    try {
      const accountsResponse = await agenticQuotaApi.accounts();
      if (!isCurrent()) return;
      setAvailable(true);
      setAccounts(accountsResponse.accounts ?? []);
      setPollInterval(accountsResponse.poll_interval ?? '');
      const { from, to } = poolRange(Date.now(), query.offsetDays);
      const results = await Promise.all(
        POOL_PROVIDERS.map((provider) =>
          agenticQuotaApi
            .pool({
              provider,
              kind: query.kind,
              from,
              to,
              step: '30m',
              lookback: query.lookback,
              burn: query.burn,
              accounts: query.accounts,
            })
            .then((pool) => [provider, pool] as const)
        )
      );
      if (!isCurrent()) return;
      const next: Partial<Record<PoolProvider, AgenticPoolResponse>> = {};
      results.forEach(([provider, pool]) => {
        next[provider] = pool;
      });
      setPools(next);
      setGeneratedAt(Date.now());
    } catch (err: unknown) {
      if (!isCurrent()) return;
      if (isAgenticNotFound(err)) {
        setAvailable(false);
        setAccounts([]);
        setPools({});
        return;
      }
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (isCurrent()) setLoading(false);
    }
    // rangeKey captures every query field the request depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, rangeKey]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const refreshAll = useCallback(async () => {
    if (!connected || available === false) return;
    setRefreshing(true);
    try {
      await agenticQuotaApi.refresh();
      await reload();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshing(false);
    }
  }, [available, connected, reload]);

  const refreshAccount = useCallback(
    async (authIndex: string) => {
      if (!connected || available === false) return;
      setRefreshing(true);
      try {
        await agenticQuotaApi.refresh(authIndex);
        await reload();
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setRefreshing(false);
      }
    },
    [available, connected, reload]
  );

  return {
    available,
    loading,
    refreshing,
    error,
    accounts,
    pools,
    pollInterval,
    generatedAt,
    reload,
    refreshAll,
    refreshAccount,
  };
}
