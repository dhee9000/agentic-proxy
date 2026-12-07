/**
 * Dashboard: the stock hero (grid wash, verdict title with the breathing
 * period dot, glass requests panel, LiveWire pulse) over a dense information
 * layer: period selector with deltas, KPI row, token trend by model,
 * models and clients, credential quota strip, live sessions.
 *
 * Period-scoped numbers come from the agentic usage summary; when that
 * endpoint is absent (stock backend) the page falls back to the 200-minute
 * request buckets every backend provides. The hero reveal is the only
 * non-user-triggered motion on the page.
 */

import { useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { IconEye, IconEyeOff, IconRefreshCw } from '@/components/ui/icons';
import { Select } from '@/components/ui/Select';
import { useAuthStore } from '@/stores';
import { useHeaderRefresh } from '@/hooks/useHeaderRefresh';
import { useCountUp, useRevealGroup } from '@/hooks/motion';
import { useNow } from '@/hooks/useNow';
import { useShowEmails } from '@/features/quota/pooled/showEmails';
import { formatCompactNumber, formatPercent } from '@/utils/format';
import { DASHBOARD_PERIODS, type DashboardPeriod } from '@/services/api/dashboardUsage';
import { useDashboardOverview } from './hooks/useDashboardOverview';
import { useDashboardUsage } from './hooks/useDashboardUsage';
import { LiveWire } from './components/LiveWire';
import { Meter } from './components/Meter';
import { ThroughputChart } from './components/ThroughputChart';
import { TokenTrendChart } from './components/TokenTrendChart';
import { ShareList } from './components/ShareList';
import { QuotaStrip } from './components/QuotaStrip';
import { LiveSessions } from './components/LiveSessions';
import {
  DELTA_NOTABLE_PERCENT,
  cacheRate,
  countCredentials,
  deltaPercent,
  formatDelta,
  liveSessions,
} from './metrics';
import { splitWindowMinutes, toneForSuccessRate, type MeterTone } from './utils';
import styles from './dashboard.module.scss';

const DASH = '—';

/** Accent colour by severity; neutral cards keep the border colour. */
const TILE_ACCENTS: Record<MeterTone, string> = {
  good: 'var(--viz-success)',
  warning: 'var(--amber-color)',
  critical: 'var(--viz-failure)',
  idle: 'var(--text-quaternary)',
};

/** Big numbers: thousands separators up to six digits, compact beyond. */
const formatHeadline = (value: number): string =>
  value < 100_000 ? value.toLocaleString() : formatCompactNumber(value);

interface KpiCardProps {
  label: string;
  value: string;
  delta?: number | null;
  context: string;
  tone?: MeterTone;
  /** 0–100 severity meter under the number (success rate, cache rate). */
  meter?: number | null;
}

function KpiCard({ label, value, delta, context, tone, meter }: KpiCardProps) {
  const { t } = useTranslation();
  const notable = delta !== null && delta !== undefined && Math.abs(delta) >= DELTA_NOTABLE_PERCENT;
  return (
    <article
      className={styles.statTile}
      style={{ '--tile-accent': tone ? TILE_ACCENTS[tone] : 'var(--border-hover)' } as React.CSSProperties}
    >
      <span className={styles.statLabel}>{label}</span>
      <span className={styles.statValueRow}>
        <strong className={styles.statValue}>{value}</strong>
        {delta !== null && delta !== undefined && (
          <span
            className={`${styles.statDelta} ${notable ? styles.statDeltaNotable : ''}`}
            title={t('dashboard_v2.delta_hint')}
          >
            {formatDelta(delta)}
          </span>
        )}
      </span>
      <span className={styles.statContext}>{context}</span>
      {meter !== undefined && (
        <Meter value={meter} tone={tone} ariaLabel={label} className={styles.statMeter} />
      )}
    </article>
  );
}

export function DashboardPage() {
  const { t, i18n } = useTranslation();
  const nowMs = useNow();
  const serverVersion = useAuthStore((state) => state.serverVersion);
  const [showEmails, toggleShowEmails] = useShowEmails();

  const overview = useDashboardOverview();
  const { connected, connectionStatus, traffic, credentials: fileCredentials } = overview;
  const usage = useDashboardUsage(connected);
  const { summary, accounts, sessions, period, setPeriod, client, setClient } = usage;

  const refresh = useCallback(async () => {
    await Promise.allSettled([overview.refresh(), usage.reloadAll()]);
  }, [overview.refresh, usage.reloadAll]); // eslint-disable-line react-hooks/exhaustive-deps
  useHeaderRefresh(refresh, connected);

  /* The hero is the one page-load reveal; everything below renders in place. */
  const heroRef = useRevealGroup<HTMLElement>();

  const data = summary.data;
  const summaryOn = summary.available === true && data !== null;
  const totals = data?.totals;
  const previous = data?.previous;

  // Requests: period totals when available, otherwise the rolling 200-minute window.
  const requests = summaryOn ? totals!.requests : traffic.total;
  const success = summaryOn ? totals!.success : traffic.totalSuccess;
  const failed = summaryOn ? totals!.failed : traffic.totalFailure;
  const successRate = requests > 0 ? (success / requests) * 100 : null;
  const successTone = toneForSuccessRate(successRate);
  const requestsDelta = summaryOn ? deltaPercent(totals!.requests, previous!.requests) : null;
  const tokensDelta = summaryOn ? deltaPercent(totals!.total_tokens, previous!.total_tokens) : null;
  const rate = summaryOn ? cacheRate(totals!.cache_read_tokens, totals!.input_tokens) : null;
  const rateTone: MeterTone = rate === null ? 'idle' : rate >= 50 ? 'good' : rate >= 25 ? 'warning' : 'critical';

  const animatedRequests = useCountUp(requests, connected);

  const windowLabel = useMemo(() => {
    if (traffic.windowMinutes <= 0) return DASH;
    const { hours, minutes } = splitWindowMinutes(traffic.windowMinutes);
    if (hours === 0) return t('dashboard.window_m', { minutes });
    if (minutes === 0) return t('dashboard.window_h', { hours });
    return t('dashboard.window_hm', { hours, minutes });
  }, [traffic.windowMinutes, t]);

  const heroSparkPoints = useMemo(
    () => traffic.buckets.map((bucket) => bucket.success + bucket.failed),
    [traffic.buckets]
  );

  /** The title is a computed verdict; its full stop doubles as the status light. */
  const verdict = useMemo(() => {
    if (!connected) {
      return connectionStatus === 'connecting'
        ? { key: 'hero_verdict_connecting', accent: 'var(--amber-color)' }
        : { key: 'hero_verdict_offline', accent: 'var(--text-quaternary)' };
    }
    if (requests === 0 || successRate === null) {
      return { key: 'hero_verdict_idle', accent: 'var(--text-quaternary)' };
    }
    const keyByTone: Record<MeterTone, string> = {
      good: 'hero_verdict_good',
      warning: 'hero_verdict_warning',
      critical: 'hero_verdict_critical',
      idle: 'hero_verdict_idle',
    };
    return { key: keyByTone[successTone], accent: TILE_ACCENTS[successTone] };
  }, [connected, connectionStatus, requests, successRate, successTone]);

  const heroAlive = connected && traffic.total > 0;
  const connectionLabel = t(
    connectionStatus === 'connected'
      ? 'common.connected'
      : connectionStatus === 'connecting'
        ? 'common.connecting'
        : 'common.disconnected'
  );
  const versionLabel = serverVersion ? `v${serverVersion.trim().replace(/^[vV]+/, '')}` : null;
  const heroMetaLine = [versionLabel, connectionLabel].filter(Boolean).join(' · ');

  const accountRows = useMemo(() => accounts.data?.accounts ?? [], [accounts.data]);
  const credentialCounts = useMemo(() => countCredentials(accountRows), [accountRows]);
  const credentialsFromQuota = accounts.available === true && accountRows.length > 0;
  const credentialsValue = credentialsFromQuota
    ? credentialCounts.total
    : fileCredentials
      ? fileCredentials.total
      : null;

  const labelFor = useCallback(
    (authId: string): string => {
      const account = accountRows.find((a) => a.auth_id === authId || a.auth_index === authId);
      return account?.nickname || account?.email || authId;
    },
    [accountRows]
  );

  const live = useMemo(() => liveSessions(sessions.data?.sessions, nowMs), [sessions.data, nowMs]);

  const clientOptions = useMemo(() => {
    const names = data?.client_options ?? [];
    return [
      { value: '', label: t('dashboard_v2.all_clients') },
      ...names.map((name) => ({
        value: name,
        label: name === 'unattributed' ? t('dashboard_v2.client_unattributed') : name,
      })),
    ];
  }, [data?.client_options, t]);

  const series = data?.series ?? [];
  const periodLabel = t(`dashboard_v2.period_${period}`);
  const heroFigureMeta = summaryOn
    ? t('dashboard_v2.hero_period_meta', { period: periodLabel })
    : t('dashboard.hero_window_meta', { window: windowLabel });

  return (
    <div className={styles.page}>
      <div className={styles.ambient} aria-hidden="true">
        <span className={styles.washTop} />
        <span className={styles.gridWash} />
      </div>

      {/* ---------- Hero ---------- */}
      <section className={styles.hero} ref={heroRef}>
        <div className={styles.heroCopy}>
          <h1 className={styles.heroTitle} data-reveal>
            {t(`dashboard.${verdict.key}`)}
            <span
              className={`${styles.heroPeriod} ${heroAlive ? styles.heroPeriodLive : ''}`}
              style={{ color: verdict.accent }}
            >
              {t('dashboard.hero_period')}
            </span>
          </h1>
          <p className={styles.heroMeta} data-reveal>
            {heroMetaLine}
          </p>
          <div className={styles.heroActions} data-reveal>
            <div className={styles.segment} role="radiogroup" aria-label={t('dashboard_v2.period_aria')}>
              {DASHBOARD_PERIODS.map((key: DashboardPeriod) => (
                <button
                  key={key}
                  type="button"
                  role="radio"
                  aria-checked={period === key}
                  className={`${styles.segmentButton} ${period === key ? styles.segmentActive : ''}`}
                  onClick={() => setPeriod(key)}
                  disabled={summary.available === false}
                >
                  {t(`dashboard_v2.period_${key}`)}
                </button>
              ))}
            </div>
            {summaryOn && clientOptions.length > 1 && (
              <Select
                value={client}
                options={clientOptions}
                onChange={setClient}
                size="sm"
                fullWidth={false}
                className={styles.clientSelect}
                ariaLabel={t('dashboard_v2.client_filter_aria')}
              />
            )}
            <button
              type="button"
              className={styles.iconButton}
              aria-pressed={showEmails}
              onClick={toggleShowEmails}
              title={t(showEmails ? 'quota_management.hide_emails' : 'quota_management.show_emails')}
            >
              {showEmails ? <IconEyeOff size={15} /> : <IconEye size={15} />}
            </button>
            <button
              type="button"
              className={styles.iconButton}
              onClick={() => void refresh()}
              disabled={!connected}
              title={t('dashboard_v2.refresh')}
            >
              <IconRefreshCw size={15} className={summary.loading ? styles.spinning : undefined} />
            </button>
          </div>
        </div>

        <div className={styles.heroPanel} data-reveal="scale">
          <div className={styles.heroPanelTop}>
            <span className={styles.heroPanelLabel}>{t('dashboard.hero_requests_label')}</span>
            {connected && (
              <span className={styles.liveBadge}>
                <i className={styles.liveDot} aria-hidden="true" />
                {t('dashboard.hero_live')}
              </span>
            )}
          </div>
          <strong className={styles.heroFigure}>
            {connected ? formatHeadline(animatedRequests) : DASH}
          </strong>
          <span className={styles.heroPanelMeta}>
            {heroFigureMeta}
            {requestsDelta !== null && (
              <>
                {' · '}
                <span
                  className={Math.abs(requestsDelta) >= DELTA_NOTABLE_PERCENT ? styles.statDeltaNotable : undefined}
                  title={t('dashboard_v2.delta_hint')}
                >
                  {formatDelta(requestsDelta)}
                </span>
              </>
            )}
          </span>
          {requests > 0 && (
            <div className={styles.ratioBar} aria-hidden="true">
              {success > 0 && (
                <span
                  className={`${styles.ratioSegment} ${styles.splitSuccess}`}
                  style={{ flexGrow: success }}
                />
              )}
              {failed > 0 && (
                <span
                  className={`${styles.ratioSegment} ${styles.splitFailure}`}
                  style={{ flexGrow: failed }}
                />
              )}
            </div>
          )}
          <div className={styles.heroSplit}>
            <span className={styles.heroSplitItem}>
              <i className={`${styles.splitSwatch} ${styles.splitSuccess}`} aria-hidden="true" />
              {t('stats.success')}
              <b>{success.toLocaleString()}</b>
            </span>
            <span className={styles.heroSplitItem}>
              <i className={`${styles.splitSwatch} ${styles.splitFailure}`} aria-hidden="true" />
              {t('stats.failure')}
              <b>{failed.toLocaleString()}</b>
            </span>
          </div>
        </div>

        <div className={styles.heroWire}>
          <LiveWire
            points={heroSparkPoints}
            ariaLabel={t('dashboard.hero_spark_label', { window: windowLabel })}
          />
        </div>
      </section>

      {summary.available === false && (
        <p className={styles.notice}>{t('dashboard_v2.summary_unavailable')}</p>
      )}
      {summary.error && <p className={`${styles.notice} ${styles.noticeError}`}>{summary.error}</p>}

      {/* ---------- KPI ---------- */}
      <section className={styles.statsRow} aria-label={t('dashboard_v2.kpi_aria')}>
        <KpiCard
          label={t('dashboard_v2.kpi_requests')}
          value={connected ? formatCompactNumber(requests) : DASH}
          delta={requestsDelta}
          context={
            requests > 0
              ? t('dashboard_v2.kpi_requests_context', {
                  success: success.toLocaleString(),
                  failed: failed.toLocaleString(),
                })
              : summaryOn
                ? t('dashboard_v2.empty_period')
                : t('dashboard_v2.kpi_requests_window', { window: windowLabel })
          }
        />
        <KpiCard
          label={t('dashboard_v2.kpi_success_rate')}
          value={successRate === null ? DASH : formatPercent(successRate)}
          tone={successTone}
          meter={successRate}
          context={
            requests > 0
              ? t('dashboard_v2.kpi_success_context', { failed: failed.toLocaleString() })
              : t('dashboard_v2.empty_period')
          }
        />
        <KpiCard
          label={t('dashboard_v2.kpi_tokens')}
          value={summaryOn ? formatCompactNumber(totals!.total_tokens) : DASH}
          delta={tokensDelta}
          context={
            summaryOn
              ? t('dashboard_v2.kpi_tokens_context', {
                  input: formatCompactNumber(totals!.input_tokens),
                  output: formatCompactNumber(totals!.output_tokens),
                  cache: formatCompactNumber(totals!.cache_read_tokens),
                  reasoning: formatCompactNumber(totals!.reasoning_tokens),
                })
              : t('dashboard_v2.needs_summary')
          }
        />
        <KpiCard
          label={t('dashboard_v2.kpi_cache_rate')}
          value={rate === null ? DASH : formatPercent(rate)}
          tone={rateTone}
          meter={rate}
          context={
            summaryOn && totals!.input_tokens + totals!.cache_read_tokens > 0
              ? t('dashboard_v2.kpi_cache_context', {
                  cache: formatCompactNumber(totals!.cache_read_tokens),
                  input: formatCompactNumber(totals!.input_tokens),
                })
              : summaryOn
                ? t('dashboard_v2.empty_period')
                : t('dashboard_v2.needs_summary')
          }
        />
        <KpiCard
          label={t('dashboard_v2.kpi_credentials')}
          value={credentialsValue === null ? DASH : credentialsValue.toLocaleString()}
          tone={credentialsFromQuota && credentialCounts.blocked > 0 ? 'warning' : undefined}
          context={
            credentialsFromQuota
              ? t('dashboard_v2.kpi_credentials_context', {
                  serving: credentialCounts.serving,
                  blocked: credentialCounts.blocked,
                  disabled: credentialCounts.disabled,
                })
              : fileCredentials
                ? t('dashboard_v2.kpi_credentials_context', {
                    serving: fileCredentials.active,
                    blocked: fileCredentials.unavailable,
                    disabled: fileCredentials.disabled,
                  })
                : t('dashboard_v2.credentials_empty')
          }
        />
      </section>

      {summaryOn && (
        <section className={styles.mainGrid}>
          <div className={styles.panel}>
            <header className={styles.panelHead}>
              <h2 className={styles.panelTitle}>{t('dashboard_v2.trend_title')}</h2>
              <span className={styles.panelMeta}>{periodLabel}</span>
            </header>
            <TokenTrendChart
              points={data!.trend ?? []}
              series={series}
              bucket={data!.bucket}
              locale={i18n.language}
            />
          </div>
          <div className={styles.panel}>
            <ShareList
              models={data!.models ?? []}
              clients={data!.clients ?? []}
              series={series}
              trend={data!.trend ?? []}
            />
          </div>
        </section>
      )}

      <section className={styles.secondaryGrid}>
        <div className={styles.panel}>
          <header className={styles.panelHead}>
            <h2 className={styles.panelTitle}>{t('dashboard_v2.quota_title')}</h2>
            <Link to="/quota" className={styles.panelLink}>
              {t('dashboard_v2.quota_link')}
            </Link>
          </header>
          {accounts.available === false ? (
            <p className={styles.empty}>{t('dashboard_v2.needs_summary')}</p>
          ) : (
            <QuotaStrip accounts={accountRows} showEmails={showEmails} nowMs={nowMs} />
          )}
        </div>
        <div className={styles.panel}>
          <header className={styles.panelHead}>
            <h2 className={styles.panelTitle}>{t('dashboard_v2.live_title')}</h2>
            <span className={styles.panelMeta}>
              {sessions.available === false
                ? t('dashboard_v2.needs_summary')
                : t('dashboard_v2.live_meta', { count: live.length })}
            </span>
          </header>
          <LiveSessions sessions={live} showEmails={showEmails} nowMs={nowMs} labelFor={labelFor} />
        </div>
      </section>

      <section className={styles.panel}>
        <header className={styles.panelHead}>
          <h2 className={styles.panelTitle}>{t('dashboard_v2.recent_title')}</h2>
          <span className={styles.panelMeta}>
            {traffic.windowMinutes > 0 ? t('dashboard_v2.recent_meta', { window: windowLabel }) : ''}
          </span>
        </header>
        <ThroughputChart traffic={traffic} />
      </section>
    </div>
  );
}
