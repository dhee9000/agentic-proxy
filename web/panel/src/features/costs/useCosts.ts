/**
 * Data hook for the Costs page: summary (window compare plus burn), the burn
 * series for the selected group, and the breakdown for the selected
 * dimension. `reload(silent)` keeps the current data on screen while the live
 * poll refreshes it, so the page does not flicker every ten seconds.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  agenticRequestsApi,
  isQueryDisabled,
  type AgenticCostsBreakdown,
  type AgenticCostsSeries,
  type AgenticCostsSummary,
  type CostDimension,
  type CostGroup,
  type PeriodSelection,
  type RequestFilters,
} from '@/services/api/agenticRequests';
import { isPeriodReady, periodKey } from '@/features/requests/period';
import { classifyError, type ArchiveAvailability } from '@/features/requests/useRequests';
import type { Loadable } from '@/features/insights/useInsights';

const idle = <T,>(): Loadable<T> => ({ loading: false, error: '', data: null });

export interface CostsState {
  availability: ArchiveAvailability;
  summary: Loadable<AgenticCostsSummary>;
  series: Loadable<AgenticCostsSeries>;
  breakdown: Loadable<AgenticCostsBreakdown>;
  refreshing: boolean;
  updatedAt: number;
  reload: (silent?: boolean) => Promise<void>;
}

export function useCosts(
  connected: boolean,
  period: PeriodSelection,
  filters: RequestFilters,
  group: CostGroup,
  dimension: CostDimension
): CostsState {
  const [availability, setAvailability] = useState<ArchiveAvailability>('unknown');
  const [summary, setSummary] = useState<Loadable<AgenticCostsSummary>>(idle);
  const [seriesByGroup, setSeriesByGroup] = useState<Partial<Record<CostGroup, Loadable<AgenticCostsSeries>>>>({});
  const [breakdowns, setBreakdowns] = useState<Partial<Record<CostDimension, Loadable<AgenticCostsBreakdown>>>>({});
  const [updatedAt, setUpdatedAt] = useState(0);
  const generation = useRef(0);
  const scopeKey = `${periodKey(period)}|${JSON.stringify(filters)}`;

  const run = useCallback(
    async <T,>(
      fetcher: () => Promise<T | { enabled: false }>,
      set: (update: (prev: Loadable<T>) => Loadable<T>) => void,
      gen: number,
      silent: boolean
    ) => {
      set((prev) => ({ loading: true, error: '', data: silent ? prev.data : null }));
      try {
        const result = await fetcher();
        if (gen !== generation.current) return;
        if (isQueryDisabled(result)) {
          setAvailability('disabled');
          set(() => idle<T>());
          return;
        }
        setAvailability('ok');
        set(() => ({ loading: false, error: '', data: result }));
        setUpdatedAt(Date.now());
      } catch (err: unknown) {
        if (gen !== generation.current) return;
        const { availability: next, message } = classifyError(err);
        if (next !== 'ok') setAvailability(next);
        set((prev) => ({ loading: false, error: message, data: silent ? prev.data : null }));
      }
    },
    []
  );

  const setSeries = useCallback(
    (key: CostGroup) => (update: (prev: Loadable<AgenticCostsSeries>) => Loadable<AgenticCostsSeries>) =>
      setSeriesByGroup((prev) => ({ ...prev, [key]: update(prev[key] ?? idle<AgenticCostsSeries>()) })),
    []
  );
  const setBreakdown = useCallback(
    (key: CostDimension) => (update: (prev: Loadable<AgenticCostsBreakdown>) => Loadable<AgenticCostsBreakdown>) =>
      setBreakdowns((prev) => ({ ...prev, [key]: update(prev[key] ?? idle<AgenticCostsBreakdown>()) })),
    []
  );

  const reload = useCallback(
    async (silent = false) => {
      if (!connected || !isPeriodReady(period)) return;
      const gen = ++generation.current;
      if (silent) {
        // Keep what is on screen; drop other tabs so they refetch fresh when selected.
        setSeriesByGroup((prev) => (prev[group] ? { [group]: prev[group] } : {}));
        setBreakdowns((prev) => (prev[dimension] ? { [dimension]: prev[dimension] } : {}));
      } else {
        setSeriesByGroup({});
        setBreakdowns({});
      }
      await Promise.all([
        run(() => agenticRequestsApi.costsSummary(period, filters), (update) => setSummary(update), gen, silent),
        run(() => agenticRequestsApi.costsSeries(period, group, filters), setSeries(group), gen, silent),
        run(() => agenticRequestsApi.costsBreakdown(period, dimension, filters), setBreakdown(dimension), gen, silent),
      ]);
    },
    // scopeKey stands in for period/filters identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [connected, scopeKey, group, dimension, run, setSeries, setBreakdown]
  );

  useEffect(() => {
    void reload();
    // Only re-run on scope changes; group and dimension changes load below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, scopeKey]);

  useEffect(() => {
    if (!connected || availability !== 'ok' || seriesByGroup[group]) return;
    void run(() => agenticRequestsApi.costsSeries(period, group, filters), setSeries(group), generation.current, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group, availability, connected]);

  useEffect(() => {
    if (!connected || availability !== 'ok' || breakdowns[dimension]) return;
    void run(
      () => agenticRequestsApi.costsBreakdown(period, dimension, filters),
      setBreakdown(dimension),
      generation.current,
      false
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dimension, availability, connected]);

  const series = useMemo(() => seriesByGroup[group] ?? idle<AgenticCostsSeries>(), [seriesByGroup, group]);
  const breakdown = useMemo(() => breakdowns[dimension] ?? idle<AgenticCostsBreakdown>(), [breakdowns, dimension]);

  return {
    availability,
    summary,
    series,
    breakdown,
    refreshing: summary.loading || series.loading || breakdown.loading,
    updatedAt,
    reload,
  };
}
