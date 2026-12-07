/**
 * Data hook for the Hub Health page (agentic-proxy backend).
 *
 * Three independent sections: ClickHouse sink status (refreshed every 10 s
 * while the page is mounted), the quota poller summary, and credential
 * cooldowns from the credential list. One unavailable endpoint does not
 * blank the others.
 */

import { useCallback, useEffect, useState } from 'react';
import { useInterval } from '@/hooks/useInterval';
import { useAgenticSection, type SectionState } from '@/hooks/useAgenticSection';
import { agenticQuotaApi, type AgenticAccountsResponse } from '@/services/api/agenticQuota';
import { agenticObservabilityApi, type AgenticClickHouseStatus } from '@/services/api/agenticObservability';
import { authFilesApi } from '@/services/api/authFiles';
import type { AuthFileItem } from '@/types/authFile';

export const CLICKHOUSE_REFRESH_MS = 10_000;

/** Empty bodies and legacy backends surface as a disabled sink, not an error. */
function normalizeClickHouse(raw: AgenticClickHouseStatus | string | null | undefined): AgenticClickHouseStatus {
  if (!raw || typeof raw !== 'object') return { enabled: false };
  if (typeof raw.enabled === 'boolean') return raw;
  // Older builds omit `enabled`; the presence of sink stats implies on.
  return { ...raw, enabled: !!raw.sink };
}

const fetchClickHouse = () => agenticObservabilityApi.clickhouseStatus().then(normalizeClickHouse);
const fetchAccounts = () => agenticQuotaApi.accounts();
const fetchCredentials = () => authFilesApi.list().then((response) => response.files);

export interface HubHealthState {
  clickhouse: SectionState<AgenticClickHouseStatus>;
  poller: SectionState<AgenticAccountsResponse>;
  credentials: SectionState<AuthFileItem[]>;
  replaying: boolean;
  refreshing: boolean;
  /** Auth index of the credential whose cooldown is being cleared, if any. */
  clearingIndex: string | null;
  reloadAll: () => Promise<void>;
  replaySpool: () => Promise<void>;
  clearCooldown: (authIndex: string) => Promise<void>;
}

export function useHubHealth(connected: boolean): HubHealthState {
  const [clickhouse, reloadClickHouse] = useAgenticSection(connected, fetchClickHouse);
  const [poller, reloadPoller] = useAgenticSection(connected, fetchAccounts);
  const [credentials, reloadCredentials] = useAgenticSection(connected, fetchCredentials);
  const [replaying, setReplaying] = useState(false);
  const [clearingIndex, setClearingIndex] = useState<string | null>(null);

  useEffect(() => {
    void reloadClickHouse();
    void reloadPoller();
    void reloadCredentials();
  }, [reloadClickHouse, reloadPoller, reloadCredentials]);

  useInterval(
    () => {
      void reloadClickHouse();
    },
    connected && clickhouse.available !== false ? CLICKHOUSE_REFRESH_MS : null
  );

  const reloadAll = useCallback(async () => {
    await Promise.all([reloadClickHouse(), reloadPoller(), reloadCredentials()]);
  }, [reloadClickHouse, reloadPoller, reloadCredentials]);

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

  const clearCooldown = useCallback(
    async (authIndex: string) => {
      if (!connected || clearingIndex) return;
      setClearingIndex(authIndex);
      try {
        const result = await authFilesApi.resetCooldown(authIndex);
        if (result.status !== 'ok') throw new Error('Invalid cooldown reset response');
      } finally {
        setClearingIndex(null);
        await reloadCredentials();
      }
    },
    [connected, clearingIndex, reloadCredentials]
  );

  return {
    clickhouse,
    poller,
    credentials,
    replaying,
    refreshing: clickhouse.loading || poller.loading || credentials.loading,
    clearingIndex,
    reloadAll,
    replaySpool,
    clearCooldown,
  };
}
