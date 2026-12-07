/**
 * Dashboard: how much traffic, how much succeeded, what it cost in tokens,
 * which models and clients, which credential is draining, what is live now.
 *
 * Period-scoped numbers come from the agentic usage summary; when that
 * endpoint is absent (stock backend) the page falls back to the 200-minute
 * request buckets every backend provides.
 */

import { useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { IconEye, IconEyeOff, IconRefreshCw } from '@/components/ui/icons';
import { Select } from '@/components/ui/Select';
import { useHeaderRefresh } from '@/hooks/useHeaderRefresh';
import { useNow } from '@/hooks/useNow';
import { useShowEmails } from '@/features/quota/pooled/showEmails';
import { formatCompactNumber, formatPercent } from '@/utils/format';
import { DASHBOARD_PERIODS, type DashboardPeriod } from '@/services/api/dashboardUsage';
import { useDashboardOverview } from './hooks/useDashboardOverview';
import { useDashboardUsage } from './hooks/useDashboardUsage';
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
import { splitWindowMinutes } from './utils';
import styles from './dashboard.module.scss';

const DASH = '—';

interface KpiCardProps {
  label: string;
  value: string;
  delta?: number | null;
  context: React.ReactNode;
  tone?: 'good' | 'warning' | 'critical';
}

function KpiCard({ label, value, delta, context, tone }: KpiCardProps) {
  const { t } = useTranslation();
  const notable = delta !== null && delta !== undefined && Math.abs(delta) >= DELTA_NOTABLE_PERCENT;
  return (
    <article className={styles.kpi}>
      <span className={styles.kpiLabel}>{label}</span>
      <span className={styles.kpiValueRow}>
        <strong className={`${styles.kpiValue} ${tone ? styles[`tone_${tone}`] : ''}`}>{value}</strong>
        {delta !== null && delta !== undefined && (
          <span
            className={`${styles.kpiDelta} ${notable ? styles.kpiDeltaNotable : ''}`}
            title={t('dashboard_v2.delta_hint')}
          >
            {formatDelta(delta)}
          </span>
        )}
      </span>
      <span className={styles.kpiContext}>{context}</span>
    </article>
  );
}

export function DashboardPage() {
  const { t, i18n } = useTranslation();
  const nowMs = useNow();
  const [showEmails, toggleShowEmails] = useShowEmails();

  const overview = useDashboardOverview();
  const { connected, traffic, credentials: fileCredentials } = overview;
  const usage = useDashboardUsage(connected);
  const { summary, accounts, sessions, period, setPeriod, client, setClient } = usage;

  const refresh = useCallback(async () => {
    await Promise.allSettled([overview.refresh(), usage.reloadAll()]);
  }, [overview.refresh, usage.reloadAll]); // eslint-disable-line react-hooks/exhaustive-deps
  useHeaderRefresh(refresh, connected);

  const data = summary.data;
  const summaryOn = summary.available === true && data !== null;
  const totals = data?.totals;
  const previous = data?.previous;

  // Requests: period totals when available, otherwise the rolling 200-minute window.
  const requests = summaryOn ? totals!.requests : traffic.total;
  const success = summaryOn ? totals!.success : traffic.totalSuccess;
  const failed = summaryOn ? totals!.failed : traffic.totalFailure;
  const successRate = requests > 0 ? (success / requests) * 100 : null;
  const requestsDelta = summaryOn ? deltaPercent(totals!.requests, previous!.requests) : null;
  const tokensDelta = summaryOn ? deltaPercent(totals!.total_tokens, previous!.total_tokens) : null;
  const rate = summaryOn ? cacheRate(totals!.cache_read_tokens, totals!.input_tokens) : null;

  const windowLabel = useMemo(() => {
    const { hours, minutes } = splitWindowMinutes(traffic.windowMinutes);
    if (hours === 0) return t('dashboard.window_m', { minutes });
    if (minutes === 0) return t('dashboard.window_h', { hours });
    return t('dashboard.window_hm', { hours, minutes });
  }, [traffic.windowMinutes, t]);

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
  const toneForRate =
    successRate === null ? undefined : successRate >= 95 ? 'good' : successRate >= 80 ? 'warning' : 'critical';

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>{t('dashboard_v2.title')}</h1>
        <div className={styles.controls}>
          <div className={styles.segment} role="radiogroup" aria-label={t('dashboard_v2.period_aria')}>
            {DASHBOARD_PERIODS.map((key: DashboardPeriod) => (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={period === key}
                className={`${styles.segmentButton} ${period === key ? styles.segmentActive : ''}`}
                onClick={() => setPeriod(key)}
                disabled={!summaryOn && summary.available === false}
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
      </header>

      {summary.available === false && (
        <p className={styles.notice}>{t('dashboard_v2.summary_unavailable')}</p>
      )}
      {summary.error && <p className={`${styles.notice} ${styles.noticeError}`}>{summary.error}</p>}

      <section className={styles.kpiRow} aria-label={t('dashboard_v2.kpi_aria')}>
        <KpiCard
          label={t('dashboard_v2.kpi_requests')}
          value={connected ? formatCompactNumber(requests) : DASH}
          delta={requestsDelta}
          tone={toneForRate}
          context={
            requests > 0 ? (
              <>
                {t('dashboard_v2.kpi_requests_context', {
                  success: success.toLocaleString(),
                  failed: failed.toLocaleString(),
                  rate: successRate === null ? DASH : formatPercent(successRate),
                })}
              </>
            ) : summaryOn ? (
              t('dashboard_v2.empty_period')
            ) : (
              t('dashboard_v2.kpi_requests_window', { window: windowLabel })
            )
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
          <div className={styles.card}>
            <header className={styles.cardHead}>
              <h2 className={styles.cardTitle}>{t('dashboard_v2.trend_title')}</h2>
              <span className={styles.cardMeta}>{periodLabel}</span>
            </header>
            <TokenTrendChart
              points={data!.trend ?? []}
              series={series}
              bucket={data!.bucket}
              locale={i18n.language}
            />
          </div>
          <div className={styles.card}>
            <ShareList models={data!.models ?? []} clients={data!.clients ?? []} series={series} />
          </div>
        </section>
      )}

      <section className={styles.secondaryGrid}>
        <div className={styles.card}>
          <header className={styles.cardHead}>
            <h2 className={styles.cardTitle}>{t('dashboard_v2.quota_title')}</h2>
            <Link to="/quota" className={styles.cardLink}>
              {t('dashboard_v2.quota_link')}
            </Link>
          </header>
          {accounts.available === false ? (
            <p className={styles.empty}>{t('dashboard_v2.needs_summary')}</p>
          ) : (
            <QuotaStrip accounts={accountRows} showEmails={showEmails} nowMs={nowMs} />
          )}
        </div>
        <div className={styles.card}>
          <header className={styles.cardHead}>
            <h2 className={styles.cardTitle}>{t('dashboard_v2.live_title')}</h2>
            <span className={styles.cardMeta}>
              {sessions.available === false
                ? t('dashboard_v2.needs_summary')
                : t('dashboard_v2.live_meta', { count: live.length })}
            </span>
          </header>
          <LiveSessions sessions={live} showEmails={showEmails} nowMs={nowMs} labelFor={labelFor} />
        </div>
      </section>

      <section className={styles.card}>
        <header className={styles.cardHead}>
          <h2 className={styles.cardTitle}>{t('dashboard_v2.recent_title')}</h2>
          <span className={styles.cardMeta}>
            {traffic.windowMinutes > 0 ? t('dashboard_v2.recent_meta', { window: windowLabel }) : ''}
          </span>
        </header>
        <ThroughputChart traffic={traffic} />
      </section>
    </div>
  );
}
