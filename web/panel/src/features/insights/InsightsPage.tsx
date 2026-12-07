/**
 * Insights page (agentic-proxy): period compare KPIs, tokens by model over
 * time (the memorable element), token composition, breakdown tabs, failures.
 */

import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconEye, IconEyeOff, IconRefreshCw } from '@/components/ui/icons';
import { Select } from '@/components/ui/Select';
import { useHeaderRefresh } from '@/hooks/useHeaderRefresh';
import { useNow } from '@/hooks/useNow';
import { useAuthStore } from '@/stores';
import { useShowEmails } from '@/features/quota/pooled/showEmails';
import headerStyles from '@/features/quota/components/QuotaHeader.module.scss';
import agenticStyles from '@/features/quota/components/QuotaHeaderAgentic.module.scss';
import type {
  AgenticInsightsTotals,
  BreakdownDimension,
  PeriodSelection,
  RequestFilters,
} from '@/services/api/agenticRequests';
import { PeriodControl } from '@/features/requests/PeriodControl';
import { ArchiveState } from '@/features/requests/ArchiveState';
import { DEFAULT_PERIOD, periodRange } from '@/features/requests/period';
import { deltaRatio, formatCompact, formatDelta, formatMs, formatPercent } from '@/features/requests/format';
import { TokensByModelChart } from './TokensByModelChart';
import { TokenComposition } from './TokenComposition';
import { BreakdownTable } from './BreakdownTable';
import { FailuresTable } from './FailuresTable';
import { useInsights } from './useInsights';
import styles from './Insights.module.scss';
import tableStyles from '@/features/requests/Requests.module.scss';

interface KpiProps {
  label: string;
  value: string;
  delta: number | null;
  compare: boolean;
  /** When true a rise is bad (latency); colours flip. */
  lowerIsBetter?: boolean;
  context?: string;
}

function Kpi({ label, value, delta, compare, lowerIsBetter, context }: KpiProps) {
  const { t } = useTranslation();
  const tone =
    delta === null || Math.round(delta * 100) === 0
      ? styles.deltaFlat
      : (delta > 0) !== !!lowerIsBetter
        ? styles.deltaUp
        : styles.deltaDown;
  return (
    <div className={styles.kpi}>
      <span className={styles.kpiLabel}>{label}</span>
      <span className={styles.kpiValue}>{value}</span>
      <span className={styles.kpiContext}>
        {compare ? (
          <>
            <span className={tone}>{formatDelta(delta)}</span> {t('insights.vs_previous')}
          </>
        ) : (
          context ?? ''
        )}
      </span>
    </div>
  );
}

function successRate(totals: AgenticInsightsTotals | undefined): number | null {
  if (!totals || totals.requests <= 0) return null;
  return totals.succeeded / totals.requests;
}

export function InsightsPage() {
  const { t, i18n } = useTranslation();
  const connectionStatus = useAuthStore((state) => state.connectionStatus);
  const connected = connectionStatus === 'connected';
  const [showEmails, toggleShowEmails] = useShowEmails();
  const [period, setPeriod] = useState<PeriodSelection>(DEFAULT_PERIOD);
  const [compare, setCompare] = useState(true);
  const [dimension, setDimension] = useState<BreakdownDimension>('model');
  const [filters, setFilters] = useState<RequestFilters>({});
  const [modelDraft, setModelDraft] = useState('');
  const data = useInsights(connected, period, filters, dimension);

  // Filter choices come from what the archive has seen in this period.
  const seriesRows = data.series.data?.rows;
  const breakdownRows = data.breakdown.data?.rows;
  const models = useMemo(() => {
    const seen = new Set<string>();
    seriesRows?.forEach((row) => {
      if (row.model) seen.add(row.model);
    });
    if (filters.model) seen.add(filters.model);
    return [...seen].sort();
  }, [seriesRows, filters.model]);
  const providers = useMemo(() => {
    const seen = new Set<string>(['claude', 'codex']);
    if (dimension === 'provider') {
      breakdownRows?.forEach((row) => {
        if (row.key) seen.add(row.key);
      });
    }
    if (filters.provider) seen.add(filters.provider);
    return [{ value: '', label: t('insights.provider_all') }, ...[...seen].sort().map((value) => ({ value, label: value }))];
  }, [breakdownRows, dimension, filters.provider, t]);
  const applyModel = () => setFilters((prev) => ({ ...prev, model: modelDraft.trim() || undefined }));

  useHeaderRefresh(data.reload, connected);

  const current = data.summary.data?.current;
  const previous = data.summary.data?.previous;
  const nowMs = useNow();
  const range = useMemo(() => periodRange(period, nowMs), [period, nowMs]);

  const rateNow = successRate(current);
  const ratePrev = successRate(previous);
  const rateDelta = rateNow !== null && ratePrev !== null && ratePrev > 0 ? (rateNow - ratePrev) / ratePrev : null;

  const ready = data.availability === 'ok';

  return (
    <div className={tableStyles.page}>
      <header className={headerStyles.header}>
        <div className={headerStyles.copy}>
          <h1 className={headerStyles.title}>{t('insights.title')}</h1>
          <p className={headerStyles.meta}>
            <span className={ready ? headerStyles.metaLoaded : headerStyles.metaMuted}>
              {ready && current
                ? t('insights.meta_requests', { count: current.requests })
                : t(`requests.availability_${data.availability}`)}
            </span>
            {ready && data.series.data && (
              <>
                <span className={headerStyles.metaDot}>·</span>
                <span className={headerStyles.metaMuted}>
                  {t('insights.meta_bucket', { bucket: t(`insights.bucket_${data.series.data.bucket_seconds}`) })}
                </span>
              </>
            )}
          </p>
        </div>
        <div className={headerStyles.actions}>
          <button type="button" className={agenticStyles.secondaryAction} aria-pressed={showEmails} onClick={toggleShowEmails}>
            {showEmails ? <IconEyeOff size={14} /> : <IconEye size={14} />}
            {t(showEmails ? 'quota_management.hide_emails' : 'quota_management.show_emails')}
          </button>
          <button
            type="button"
            className={headerStyles.primaryAction}
            onClick={() => void data.reload()}
            disabled={!connected || data.refreshing}
          >
            <IconRefreshCw size={14} className={data.refreshing ? headerStyles.spinning : undefined} />
            {t('insights.refresh')}
          </button>
        </div>
      </header>

      <div className={tableStyles.filters} role="search" aria-label={t('requests.filters')}>
        <PeriodControl value={period} onChange={setPeriod} disabled={!connected} />
        <Select
          value={filters.provider ?? ''}
          options={providers}
          onChange={(value) => setFilters((prev) => ({ ...prev, provider: value || undefined }))}
          ariaLabel={t('insights.filter_provider')}
          size="sm"
          className={tableStyles.filterSelect}
        />
        <input
          className={tableStyles.filterInput}
          list="agentic-insights-models"
          placeholder={t('insights.filter_model')}
          aria-label={t('insights.filter_model')}
          value={modelDraft}
          onChange={(event) => setModelDraft(event.target.value)}
          onBlur={applyModel}
          onKeyDown={(event) => {
            if (event.key === 'Enter') applyModel();
          }}
        />
        <datalist id="agentic-insights-models">
          {models.map((model) => (
            <option key={model} value={model} />
          ))}
        </datalist>
        <label className={styles.compareToggle}>
          <input type="checkbox" checked={compare} onChange={(event) => setCompare(event.target.checked)} />
          {t('insights.compare_previous')}
        </label>
      </div>

      {!ready && (
        <section className={tableStyles.card}>
          <ArchiveState availability={data.availability} error={data.summary.error} loading={data.summary.loading} />
        </section>
      )}

      {ready && (
        <>
          <div className={styles.kpiRow}>
            <Kpi
              label={t('insights.kpi_tokens')}
              value={formatCompact(current?.total_tokens ?? 0)}
              delta={deltaRatio(current?.total_tokens ?? 0, previous?.total_tokens ?? 0)}
              compare={compare}
              context={t('insights.kpi_tokens_context', {
                input: formatCompact((current?.input_tokens ?? 0) + (current?.cache_read_tokens ?? 0) + (current?.cache_write_tokens ?? 0)),
                output: formatCompact(current?.output_tokens ?? 0),
              })}
            />
            <Kpi
              label={t('insights.kpi_requests')}
              value={formatCompact(current?.requests ?? 0)}
              delta={deltaRatio(current?.requests ?? 0, previous?.requests ?? 0)}
              compare={compare}
              context={t('insights.kpi_requests_context', { failed: current?.failed_requests ?? 0 })}
            />
            <Kpi
              label={t('insights.kpi_success')}
              value={rateNow === null ? '—' : formatPercent(rateNow)}
              delta={rateDelta}
              compare={compare}
              context={t('insights.kpi_success_context', { ok: current?.succeeded ?? 0, total: current?.requests ?? 0 })}
            />
            <Kpi
              label={t('insights.kpi_p95')}
              value={formatMs(current?.latency_p95 ?? null)}
              delta={deltaRatio(current?.latency_p95 ?? 0, previous?.latency_p95 ?? 0)}
              compare={compare}
              lowerIsBetter
              context={t('insights.kpi_p95_context', { p50: formatMs(current?.latency_p50 ?? null), ttft: formatMs(current?.ttft_p50 ?? null) })}
            />
          </div>

          <section className={tableStyles.card} aria-label={t('insights.series_title')}>
            <header className={tableStyles.cardHeader}>
              <h2>{t('insights.series_title')}</h2>
            </header>
            {data.series.error && (
              <div className={tableStyles.errorLine} role="alert">
                {data.series.error}
              </div>
            )}
            <TokensByModelChart
              rows={data.series.data?.rows ?? []}
              bucketSeconds={data.series.data?.bucket_seconds ?? 3600}
              fromMs={range.fromMs}
              toMs={range.toMs}
              locale={i18n.language}
            />
          </section>

          <section className={tableStyles.card} aria-label={t('insights.composition_title')}>
            <header className={tableStyles.cardHeader}>
              <h2>{t('insights.composition_title')}</h2>
            </header>
            {current && <TokenComposition totals={current} />}
          </section>

          <BreakdownTable state={data.breakdown} dimension={dimension} onDimension={setDimension} showEmails={showEmails} />
          <FailuresTable state={data.failures} />
        </>
      )}
    </div>
  );
}

export default InsightsPage;
