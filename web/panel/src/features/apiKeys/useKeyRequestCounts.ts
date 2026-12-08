/**
 * Requests per access key over the last 24 hours, from the ClickHouse
 * `insights_breakdown` query keyed by `api_key_hash`. The hub has no other
 * per-client-key counter (`/observability/usage/api-keys` reports upstream
 * provider keys), so when the archive is off, unreachable or missing this
 * resolves to null and the page simply omits the figure.
 */

import { useEffect, useState } from 'react';
import { agenticRequestsApi, isQueryDisabled } from '@/services/api/agenticRequests';
import { DEFAULT_PERIOD } from '@/features/requests/period';

export type KeyRequestCounts = Map<string, number> | null;

export function useKeyRequestCounts(connected: boolean, refreshToken = 0): KeyRequestCounts {
  const [counts, setCounts] = useState<KeyRequestCounts>(null);

  useEffect(() => {
    if (!connected) {
      setCounts(null);
      return;
    }
    let cancelled = false;
    agenticRequestsApi
      .breakdown(DEFAULT_PERIOD, 'key')
      .then((result) => {
        if (cancelled) return;
        if (isQueryDisabled(result)) {
          setCounts(null);
          return;
        }
        setCounts(new Map(result.rows.map((row) => [row.key, row.requests])));
      })
      .catch(() => {
        if (!cancelled) setCounts(null);
      });
    return () => {
      cancelled = true;
    };
  }, [connected, refreshToken]);

  return counts;
}
