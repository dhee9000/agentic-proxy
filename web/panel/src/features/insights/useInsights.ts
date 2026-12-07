/**
 * Data hook for the Insights page. Summary, series and failures load with the
 * period; breakdowns load per active tab and are cached until the period or
 * filters change.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  agenticRequestsApi,
  isQueryDisabled,
  type AgenticInsightsBreakdown,
  type AgenticInsightsFailures,
  type AgenticInsightsSeries,
  type AgenticInsightsSummary,
  type BreakdownDimension,
  type PeriodSelection,
  type RequestFilters,
} from '@/services/api/agenticRequests';
import { isPeriodReady, periodKey } from '@/features/requests/period';
import { classifyError, type ArchiveAvailability } from '@/features/requests/useRequests';

export interface Loadable<T> {
  loading: boolean;
  error: string;
  data: T | null;
}

const idle = <T,>(): Loadable<T> => ({ loading: false, error: '', data: null });

export interface InsightsState {
  availability: ArchiveAvailability;
  summary: Loadable<AgenticInsightsSummary>;
  series: Loadable<AgenticInsightsSeries>;
  failures: Loadable<AgenticInsightsFailures>;
  breakdown: Loadable<AgenticInsightsBreakdown>;
  refreshing: boolean;
  reload: () => Promise<void>;
}

export function useInsights(
  connected: boolean,
  period: PeriodSelection,
  filters: RequestFilters,
  dimension: BreakdownDimension
): InsightsState {
  const [availability, setAvailability] = useState<ArchiveAvailability>('unknown');
  const [summary, setSummary] = useState<Loadable<AgenticInsightsSummary>>(idle);
  const [series, setSeries] = useState<Loadable<AgenticInsightsSeries>>(idle);
  const [failures, setFailures] = useState<Loadable<AgenticInsightsFailures>>(idle);
  const [breakdowns, setBreakdowns] = useState<Partial<Record<BreakdownDimension, Loadable<AgenticInsightsBreakdown>>>>({});
  const generation = useRef(0);
  const scopeKey = `${periodKey(period)}|${JSON.stringify(filters)}`;

  const run = useCallback(
    async <T,>(
      fetcher: () => Promise<T | { enabled: false }>,
      set: (next: Loadable<T>) => void,
      gen: number
    ) => {
      set({ loading: true, error: '', data: null });
      try {
        const result = await fetcher();
        if (gen !== generation.current) return;
        if (isQueryDisabled(result)) {
          setAvailability('disabled');
          set(idle<T>());
          return;
        }
        setAvailability('ok');
        set({ loading: false, error: '', data: result });
      } catch (err: unknown) {
        if (gen !== generation.current) return;
        const { availability: next, message } = classifyError(err);
        if (next !== 'ok') setAvailability(next);
        set({ loading: false, error: message, data: null });
      }
    },
    []
  );

  const reload = useCallback(async () => {
    if (!connected || !isPeriodReady(period)) return;
    const gen = ++generation.current;
    setBreakdowns({});
    await Promise.all([
      run(() => agenticRequestsApi.summary(period, filters), setSummary, gen),
      run(() => agenticRequestsApi.series(period, filters), setSeries, gen),
      run(() => agenticRequestsApi.failures(period, filters), setFailures, gen),
      run(
        () => agenticRequestsApi.breakdown(period, dimension, filters),
        (next) => setBreakdowns((prev) => ({ ...prev, [dimension]: next })),
        gen
      ),
    ]);
    // scopeKey stands in for period/filters identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, scopeKey, dimension, run]);

  useEffect(() => {
    void reload();
    // Only re-run on scope changes, not on tab changes (handled below).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, scopeKey]);

  useEffect(() => {
    if (!connected || availability !== 'ok' || breakdowns[dimension]) return;
    const gen = generation.current;
    void run(
      () => agenticRequestsApi.breakdown(period, dimension, filters),
      (next) => setBreakdowns((prev) => ({ ...prev, [dimension]: next })),
      gen
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dimension, availability, connected]);

  const breakdown = useMemo(() => breakdowns[dimension] ?? idle<AgenticInsightsBreakdown>(), [breakdowns, dimension]);

  return {
    availability,
    summary,
    series,
    failures,
    breakdown,
    refreshing: summary.loading || series.loading || failures.loading || breakdown.loading,
    reload,
  };
}
