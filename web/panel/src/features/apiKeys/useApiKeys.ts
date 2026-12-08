/**
 * Data hook for the API Keys page: the hub's `api-keys` list read and written
 * through /config/access/api-keys. Every mutation re-reads the list first so
 * two tabs cannot clobber each other, then refreshes the config store cache.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiKeysApi } from '@/services/api/apiKeys';
import { guardConfigConnection } from '@/services/api/configValue';
import { useConfigStore } from '@/stores';

export interface ApiKeysState {
  keys: string[];
  loading: boolean;
  saving: boolean;
  error: string;
  loaded: boolean;
}

const initialState: ApiKeysState = { keys: [], loading: false, saving: false, error: '', loaded: false };

const toMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export function useApiKeys(connected: boolean) {
  const [state, setState] = useState<ApiKeysState>(initialState);
  const requestRef = useRef(0);
  const updateConfigValue = useConfigStore((store) => store.updateConfigValue);

  const reload = useCallback(async () => {
    if (!connected) {
      setState(initialState);
      return;
    }
    const requestId = ++requestRef.current;
    setState((prev) => ({ ...prev, loading: true, error: '' }));
    try {
      const keys = await apiKeysApi.list();
      if (requestId !== requestRef.current) return;
      setState({ keys, loading: false, saving: false, error: '', loaded: true });
    } catch (err: unknown) {
      if (requestId !== requestRef.current) return;
      setState((prev) => ({ ...prev, loading: false, error: toMessage(err), loaded: true }));
    }
  }, [connected]);

  useEffect(() => {
    void reload();
  }, [reload]);

  /** Replace the hub list by applying `mutate` to a fresh read; rejects on failure. */
  const write = useCallback(
    async (mutate: (current: string[]) => string[]) => {
      const assertConnection = guardConfigConnection();
      setState((prev) => ({ ...prev, saving: true, error: '' }));
      try {
        const current = await apiKeysApi.list();
        assertConnection();
        const next = mutate(current);
        await apiKeysApi.replace(next);
        updateConfigValue('api-keys', next);
        setState({ keys: next, loading: false, saving: false, error: '', loaded: true });
        return next;
      } catch (err: unknown) {
        setState((prev) => ({ ...prev, saving: false }));
        throw err;
      }
    },
    [updateConfigValue]
  );

  const addKey = useCallback(
    (apiKey: string) => write((current) => (current.includes(apiKey) ? current : [...current, apiKey])),
    [write]
  );

  const removeKey = useCallback(
    (apiKey: string) => write((current) => current.filter((key) => key !== apiKey)),
    [write]
  );

  return { ...state, reload, addKey, removeKey };
}
