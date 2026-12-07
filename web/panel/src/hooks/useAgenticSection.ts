/**
 * One independently fetched section of an agentic-proxy page.
 *
 * A stock CLIProxyAPI backend answers 404 on the fork's endpoints; that is
 * reported as `available: false` rather than an error so one missing endpoint
 * does not blank the rest of the page.
 */

import { useCallback, useRef, useState } from 'react';
import { isAgenticNotFound } from '@/services/api/agenticQuota';

export interface SectionState<T> {
  /** null until the first probe answers; false means the endpoint is absent. */
  available: boolean | null;
  loading: boolean;
  error: string;
  data: T | null;
  updatedAt: number;
}

export const initialSection = <T,>(): SectionState<T> => ({
  available: null,
  loading: false,
  error: '',
  data: null,
  updatedAt: 0,
});

export function useAgenticSection<T>(connected: boolean, fetcher: () => Promise<T>) {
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
