/**
 * Costs page (agentic-proxy): spend in the period, burn rate and projection,
 * the burn chart by model/client/key/account (the memorable element), an
 * attribution table, and the requests behind the numbers with their
 * estimated cost. Everything is a list-price estimate from the hub's table.
 */

import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { IconEye, IconEyeOff, IconRefreshCw } from '@/components/ui/icons';
import { InfoTip } from '@/components/ui/Tooltip';
import { useHeaderRefresh } from '@/hooks/useHeaderRefresh';
import { useNow } from '@/hooks/useNow';
import { useAuthStore } from '@/stores';
import { useShowEmails } from '@/features/quota/pooled/showEmails';
import headerStyles from '@/features/quota/components/QuotaHeader.module.scss';
import agenticStyles from '@/features/quota/components/QuotaHeaderAgentic.module.scss';
import type { BurnWindow, CostDimension, CostGroup, PeriodSelection, RequestFilters } from '@/services/api/agenticRequests';
import { PeriodControl } from '@/features/requests/PeriodControl';
import { ArchiveState } from '@/features/requests/ArchiveState';
import { RequestDrawer } from '@/features/requests/RequestDrawer';
import { periodRange } from '@/features/requests/period';
import { useRequests } from '@/features/requests/useRequests';
import { deltaRatio, formatClock, formatCompact, formatDelta, formatUsd } from '@/features/requests/format';
import insightStyles from '@/features/insights/Insights.module.scss';
import tableStyles from '@/features/requests/Requests.module.scss';
import { BurnChart } from './BurnChart';
import { CostBreakdownTable } from './CostBreakdownTable';
import { CostRequestsTable } from './CostRequestsTable';
import { BURN_WINDOWS, COST_GROUPS, DEFAULT_BURN_WINDOW, projectSpend } from './stack';
import { useCosts } from './useCosts';
import { useKeyNames } from './useKeyNames';
import { useLivePoll } from './useLivePoll';
import styles from './Costs.module.scss';

const DEFAULT_COSTS_PERIOD: PeriodSelection = { preset: '1h' };
const LIVE_INTERVAL_MS = 10_000;
const BURN_LABEL: Record<BurnWindow, string> = { '5m0s': '5m', '15m0s': '15m', '1h0m0s': '1h' };

interface KpiProps {
  label: string;
  value: string;
  context: ReactNode;
  head?: ReactNode;
  tip?: ReactNode;
}

function Kpi({ label, value, context, head, tip }: KpiProps) {
  return (
    <div className={insightStyles.kpi}>
      <div className={styles.kpiHead}>
        <span className={styles.kpiLabelRow}>
          <span className={insightStyles.kpiLabel}>{label}</span>
          {tip ? <InfoTip content={tip} label={label} /> : null}
        </span>
        {head}
      </div>
      <span className={insightStyles.kpiValue}>{value}</span>
      <span className={insightStyles.kpiContext}>{context}</span>
    </div>
  );
}

export function CostsPage() {
  const { t, i18n } = useTranslation();
  const connectionStatus = useAuthStore((state) => state.connectionStatus);
  const connected = connectionStatus === 'connected';
  const [showEmails, toggleShowEmails] = useShowEmails();
  const [period, setPeriod] = useState<PeriodSelection>(DEFAULT_COSTS_PERIOD);
  const [live, setLive] = useState(true);
  const [group, setGroup] = useState<CostGroup>('model');
  const [dimension, setDimension] = useState<CostDimension>('model');
  const [burnWindow, setBurnWindow] = useState<BurnWindow>(DEFAULT_BURN_WINDOW);
  const filters = useMemo<RequestFilters>(() => ({}), []);
  const data = useCosts(connected, period, filters, group, dimension);
  const { list, reload: reloadList, loadMore, selectedId, setSelectedId, detail } = useRequests(connected, period, filters);
  const keyName = useKeyNames(connected);

  const reloadCosts = data.reload;
  const reload = useCallback(
    async (silent = false) => {
      await Promise.all([reloadCosts(silent), reloadList()]);
    },
    [reloadCosts, reloadList]
  );
  useHeaderRefresh(() => void reload(), connected);
  useLivePoll(live && connected && data.availability === 'ok', LIVE_INTERVAL_MS, () => void reload(true));

  const nowMs = useNow();
  const range = useMemo(() => periodRange(period, nowMs), [period, nowMs]);
  const ready = data.availability === 'ok';
  const summary = data.summary.data;
  const current = summary?.current;
  const previous = summary?.previous;
  const burn = summary?.burn?.[burnWindow];
  const perHour = burn?.usd_per_hour ?? 0;
  const projection = projectSpend(perHour);
  const unpricedModels = summary?.unpriced_models ?? [];
  const withDate = period.preset !== '1h';

  const estimateTip = (
    <>
      {t('costs.estimate_tip')}
      {summary?.pricing_as_of ? ` ${t('costs.pricing_as_of', { date: summary.pricing_as_of })}` : ''}
    </>
  );

  return (
    <div className={tableStyles.page}>
      <header className={headerStyles.header}>
        <div className={headerStyles.copy}>
          <h1 className={headerStyles.title}>{t('costs.title')}</h1>
          <p className={headerStyles.meta}>
            <span className={ready ? headerStyles.metaLoaded : headerStyles.metaMuted}>
              {ready && current ? t('costs.meta_spend', { usd: formatUsd(current.total_usd) }) : t(`requests.availability_${data.availability}`)}
            </span>
            {ready && data.updatedAt > 0 && (
              <>
                <span className={headerStyles.metaDot}>·</span>
                <span className={headerStyles.metaMuted}>{t('costs.meta_updated', { time: formatClock(data.updatedAt, i18n.language) })}</span>
              </>
            )}
            <span className={headerStyles.metaDot}>·</span>
            <span className={styles.estimateNote}>
              {t('costs.estimate_note')}
              <InfoTip content={estimateTip} label={t('costs.estimate_note')} />
            </span>
          </p>
        </div>
        <div className={headerStyles.actions}>
          <button
            type="button"
            className={styles.liveToggle}
            aria-pressed={live}
            onClick={() => setLive((prev) => !prev)}
            disabled={!connected}
            title={t('costs.live_hint')}
          >
            <span className={styles.liveDot} aria-hidden="true" />
            {t(live ? 'costs.live_on' : 'costs.live_off')}
          </button>
          <button type="button" className={agenticStyles.secondaryAction} aria-pressed={showEmails} onClick={toggleShowEmails}>
            {showEmails ? <IconEyeOff size={14} /> : <IconEye size={14} />}
            {t(showEmails ? 'quota_management.hide_emails' : 'quota_management.show_emails')}
          </button>
          <button
            type="button"
            className={headerStyles.primaryAction}
            onClick={() => void reload()}
            disabled={!connected || data.refreshing}
          >
            <IconRefreshCw size={14} className={data.refreshing ? headerStyles.spinning : undefined} />
            {t('costs.refresh')}
          </button>
        </div>
      </header>

      <div className={tableStyles.filters} role="search" aria-label={t('requests.filters')}>
        <PeriodControl value={period} onChange={setPeriod} disabled={!connected} />
      </div>

      {!ready && (
        <section className={tableStyles.card}>
          <ArchiveState availability={data.availability} error={data.summary.error} loading={data.summary.loading} />
        </section>
      )}

      {ready && (
        <>
          <div className={insightStyles.kpiRow}>
            <Kpi
              label={t('costs.kpi_spend')}
              value={formatUsd(current?.total_usd ?? 0)}
              context={
                <>
                  <span className={deltaClass(deltaRatio(current?.total_usd ?? 0, previous?.total_usd ?? 0))}>
                    {formatDelta(deltaRatio(current?.total_usd ?? 0, previous?.total_usd ?? 0))}
                  </span>{' '}
                  {t('costs.vs_previous')}
                </>
              }
            />
            <Kpi
              label={t('costs.kpi_burn')}
              value={t('costs.per_hour', { usd: formatUsd(perHour) })}
              context={t('costs.kpi_burn_context', { usd: formatUsd(burn?.usd ?? 0), window: BURN_LABEL[burnWindow] })}
              head={
                <div className={styles.burnSegment} role="group" aria-label={t('costs.burn_window')}>
                  {BURN_WINDOWS.map((window) => (
                    <button
                      key={window}
                      type="button"
                      className={window === burnWindow ? styles.burnActive : styles.burnButton}
                      aria-pressed={window === burnWindow}
                      onClick={() => setBurnWindow(window)}
                    >
                      {BURN_LABEL[window]}
                    </button>
                  ))}
                </div>
              }
            />
            <Kpi
              label={t('costs.kpi_projected')}
              value={t('costs.per_day', { usd: formatUsd(projection.perDay) })}
              context={t('costs.kpi_projected_context', { usd: formatUsd(projection.per30Days), window: BURN_LABEL[burnWindow] })}
            />
            <Kpi
              label={t('costs.kpi_unpriced')}
              value={formatCompact(current?.unpriced_requests ?? 0)}
              context={
                unpricedModels.length === 0
                  ? t('costs.kpi_unpriced_none')
                  : t('costs.kpi_unpriced_context', { count: unpricedModels.length })
              }
              tip={
                unpricedModels.length === 0
                  ? t('costs.unpriced_tip')
                  : `${t('costs.unpriced_tip')} ${unpricedModels.map((entry) => `${entry.model || t('costs.unknown')} (${entry.requests})`).join(', ')}`
              }
            />
          </div>

          <section className={tableStyles.card} aria-label={t('costs.chart_title', { group: t(`costs.group_${group}`) })}>
            <header className={tableStyles.cardHeader}>
              <h2>{t('costs.chart_title', { group: t(`costs.group_${group}`) })}</h2>
              <div className={tableStyles.segment} role="tablist" aria-label={t('costs.group_by')}>
                {COST_GROUPS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    role="tab"
                    aria-selected={item === group}
                    className={item === group ? tableStyles.segmentActive : tableStyles.segmentButton}
                    onClick={() => setGroup(item)}
                  >
                    {t(`costs.group_${item}`)}
                  </button>
                ))}
              </div>
            </header>
            {data.series.error && (
              <div className={tableStyles.errorLine} role="alert">
                {data.series.error}
              </div>
            )}
            <BurnChart
              rows={data.series.data?.rows ?? []}
              bucketSeconds={data.series.data?.bucket_seconds ?? 300}
              fromMs={range.fromMs}
              toMs={range.toMs}
              group={group}
              showEmails={showEmails}
              keyName={keyName}
              locale={i18n.language}
            />
          </section>

          <CostBreakdownTable
            state={data.breakdown}
            dimension={dimension}
            onDimension={setDimension}
            showEmails={showEmails}
            keyName={keyName}
          />

          <section className={tableStyles.card} aria-label={t('costs.requests_title')}>
            <header className={tableStyles.cardHeader}>
              <h2>{t('costs.requests_title')}</h2>
              <span className={tableStyles.cardSub}>
                {list.availability === 'ok' ? t('requests.meta_rows', { count: list.rows.length }) : ''}
              </span>
            </header>
            <ArchiveState availability={list.availability} error={list.error} loading={list.loading && list.rows.length === 0} />
            {list.availability === 'ok' && list.rows.length === 0 && !list.loading && (
              <p className={tableStyles.emptyNote}>{t('costs.requests_empty')}</p>
            )}
            {list.rows.length > 0 && (
              <CostRequestsTable
                rows={list.rows}
                showEmails={showEmails}
                selectedId={selectedId}
                onSelect={setSelectedId}
                withDate={withDate}
                keyName={keyName}
                locale={i18n.language}
              />
            )}
            {list.nextCursor && (
              <div className={tableStyles.loadMoreRow}>
                <button type="button" className={tableStyles.loadMore} onClick={loadMore} disabled={list.loadingMore}>
                  {list.loadingMore ? t('costs.loading') : t('costs.load_more')}
                </button>
              </div>
            )}
          </section>
        </>
      )}

      <RequestDrawer open={selectedId !== null} onClose={() => setSelectedId(null)} state={detail} showEmails={showEmails} locale={i18n.language} />
    </div>
  );
}

/** Spend going up is neither good nor bad; colour it flat and let the number speak. */
function deltaClass(delta: number | null): string {
  return delta === null ? tableStyles.muted : insightStyles.deltaFlat;
}

export default CostsPage;
