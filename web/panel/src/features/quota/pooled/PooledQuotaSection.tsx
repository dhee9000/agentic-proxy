/**
 * Pooled quota dashboard (agentic-proxy): toolbar, one hero card per
 * provider with KPIs and the recorded/projected chart, then per-account rows.
 * Rendered above the upstream per-account cards; hidden when the backend
 * lacks the agentic endpoints.
 */

import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconChevronDown, IconChevronLeft, IconChevronUp, IconRefreshCw } from '@/components/ui/icons';
import { useNow } from '@/hooks/useNow';
import {
  parseAgenticTime,
  type AgenticAccount,
  type AgenticAccountSeries,
  type AgenticWindow,
} from '@/services/api/agenticQuota';
import { formatInstant } from './format';
import { maskIdentity } from './mask';
import { PoolChart } from './PoolChart';
import {
  POOL_PROVIDERS,
  poolRange,
  type Lookback,
  type PoolKind,
  type PoolProvider,
  type PoolQuery,
  type PooledQuotaState,
  type ViewMode,
} from './usePooledQuota';
import styles from './PooledQuota.module.scss';

export interface PooledQuotaSectionProps {
  state: PooledQuotaState;
  query: PoolQuery;
  onQueryChange: (next: PoolQuery) => void;
  showEmails: boolean;
  /** Current provider tab; "all" shows every pooled provider. */
  providerFilter: string;
  disableControls: boolean;
}

const PROVIDER_COLORS: Record<PoolProvider, string> = {
  claude: '#f0866a',
  codex: '#6ea8ff',
};

const PROVIDER_LABELS: Record<PoolProvider, string> = {
  claude: 'Claude',
  codex: 'Codex',
};

const VIEW_MODES: ViewMode[] = ['remaining', 'drain', 'burn'];
const LOOKBACKS: Lookback[] = ['1h', '3h', '6h'];
const KINDS: PoolKind[] = ['weekly', 'session'];
const BURN_OPTIONS: { value: number; key: string }[] = [
  { value: 1, key: 'pool_future_same' },
  { value: 0.5, key: 'pool_future_half' },
  { value: 1.5, key: 'pool_future_more' },
  { value: 2, key: 'pool_future_double' },
];

function formatDuration(ms: number): string {
  if (ms <= 0) return '0m';
  const totalMinutes = Math.round(ms / 60000);
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function formatDate(ms: number, locale?: string): string {
  return new Date(ms).toLocaleString(locale, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatRelativePast(ms: number, nowMs: number): string {
  const delta = nowMs - ms;
  if (delta < 60000) return 'just now';
  return `${formatDuration(delta)} ago`;
}

function displayAccountName(
  account: { nickname?: string; email?: string; auth_id: string },
  showEmails: boolean
): string {
  if (account.nickname) return account.nickname;
  const raw = account.email || account.auth_id;
  return showEmails ? raw : maskIdentity(raw);
}

function windowById(account: AgenticAccount, ids: string[]): AgenticWindow | undefined {
  for (const id of ids) {
    const match = account.windows.find((w) => w.id === id);
    if (match) return match;
  }
  return undefined;
}

function remainingOf(window?: AgenticWindow): number | null {
  if (!window) return null;
  return Math.max(0, Math.min(100, 100 - window.used_percent));
}

export function PooledQuotaSection(props: PooledQuotaSectionProps) {
  const { state, query, onQueryChange, showEmails, providerFilter, disableControls } = props;
  const { t, i18n } = useTranslation();
  const nowMs = useNow(true);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const locale = i18n.language;

  const providers = useMemo(
    () => POOL_PROVIDERS.filter((p) => providerFilter === 'all' || providerFilter === p),
    [providerFilter]
  );

  const accountsByProvider = useMemo(() => {
    const map: Record<string, AgenticAccount[]> = {};
    state.accounts.forEach((account) => {
      const key = account.provider.toLowerCase();
      (map[key] ??= []).push(account);
    });
    return map;
  }, [state.accounts]);

  const labelFor = useCallback(
    (provider: PoolProvider) => (authId: string) => {
      const account = (accountsByProvider[provider] ?? []).find((a) => a.auth_id === authId);
      return account ? displayAccountName(account, showEmails) : showEmails ? authId : maskIdentity(authId);
    },
    [accountsByProvider, showEmails]
  );

  const update = useCallback(
    (patch: Partial<PoolQuery>) => onQueryChange({ ...query, ...patch }),
    [onQueryChange, query]
  );

  const range = poolRange(nowMs, query.offsetDays);
  const rangeLabel = `${range.from.toLocaleDateString(locale, { month: 'short', day: 'numeric' })} ${t('quota_management.pool_range_to')} ${range.to.toLocaleDateString(locale, { month: 'short', day: 'numeric' })}`;

  if (state.available === false) return null;

  return (
    <section className={styles.section} aria-label={t('quota_management.pool_section')}>
      <div className={styles.toolbar}>
        <div className={styles.segment} role="group" aria-label={t('quota_management.pool_view_mode')}>
          {VIEW_MODES.map((mode) => (
            <button
              key={mode}
              type="button"
              className={mode === query.viewMode ? styles.segmentActive : styles.segmentButton}
              onClick={() => update({ viewMode: mode })}
            >
              {t(`quota_management.pool_mode_${mode}`)}
            </button>
          ))}
        </div>
        <div className={styles.segment} role="group" aria-label={t('quota_management.pool_lookback')}>
          {LOOKBACKS.map((lookback) => (
            <button
              key={lookback}
              type="button"
              className={lookback === query.lookback ? styles.segmentActive : styles.segmentButton}
              onClick={() => update({ lookback })}
            >
              {lookback}
            </button>
          ))}
        </div>
        <label className={styles.futureSelect}>
          <span>{t('quota_management.pool_future')}</span>
          <select value={query.burn} onChange={(event) => update({ burn: Number(event.target.value) })}>
            {BURN_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {t(`quota_management.${option.key}`)}
              </option>
            ))}
          </select>
        </label>
        <div className={styles.segment} role="group" aria-label={t('quota_management.pool_kind')}>
          {KINDS.map((kind) => (
            <button
              key={kind}
              type="button"
              className={kind === query.kind ? styles.segmentActive : styles.segmentButton}
              onClick={() => update({ kind })}
            >
              {t(`quota_management.pool_kind_${kind}`)}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={query.accounts ? styles.segmentActive : styles.segmentButton}
          aria-pressed={query.accounts}
          onClick={() => update({ accounts: !query.accounts })}
        >
          {t('quota_management.pool_accounts_overlay')}
        </button>
        <div className={styles.rangeNav}>
          <span className={styles.rangeLabel}>{rangeLabel}</span>
          <button type="button" className={styles.iconButton} aria-label={t('quota_management.windows_prev')} onClick={() => update({ offsetDays: query.offsetDays - 1 })}>
            <IconChevronLeft size={14} />
          </button>
          <button type="button" className={styles.segmentActive} onClick={() => update({ offsetDays: 0 })}>
            {t('quota_management.windows_today')}
          </button>
          <button type="button" className={styles.iconButton} aria-label={t('quota_management.windows_next')} onClick={() => update({ offsetDays: query.offsetDays + 1 })}>
            <span className={styles.flipped}>
              <IconChevronLeft size={14} />
            </span>
          </button>
        </div>
      </div>

      {state.error && (
        <div className={styles.errorBanner} role="alert">
          {state.error}
        </div>
      )}

      {providers.map((provider) => {
        const pool = state.pools[provider];
        const accounts = accountsByProvider[provider] ?? [];
        if (!pool && accounts.length === 0) return null;
        const isCollapsed = collapsed[provider] ?? false;
        return (
          <article key={provider} className={styles.hero} style={{ '--pool-color': PROVIDER_COLORS[provider] } as React.CSSProperties}>
            <header className={styles.heroHeader}>
              <div className={styles.heroTitle}>
                <span className={styles.providerDot} aria-hidden="true" />
                <h2>{PROVIDER_LABELS[provider]}</h2>
                <span className={styles.heroCount}>
                  {t('quota_management.pool_accounts_count', { count: pool?.account_count ?? accounts.filter((a) => !a.disabled).length })}
                </span>
              </div>
              <button
                type="button"
                className={styles.iconButton}
                aria-expanded={!isCollapsed}
                aria-label={t(isCollapsed ? 'card_layout.show_details' : 'card_layout.hide_details')}
                onClick={() => setCollapsed((prev) => ({ ...prev, [provider]: !isCollapsed }))}
              >
                {isCollapsed ? <IconChevronDown size={16} /> : <IconChevronUp size={16} />}
              </button>
            </header>

            {pool && (
              <>
                <div className={styles.heroStats}>
                  <div className={styles.headline}>
                    <span className={styles.headlineValue}>{Math.round(pool.remaining)}%</span>
                    <span className={styles.headlineCap}>
                      {t('quota_management.pool_of_capacity', { capacity: Math.round(pool.capacity) })}
                    </span>
                  </div>
                  <dl className={styles.kpis}>
                    <div>
                      <dt>{t('quota_management.pool_kpi_pool_empty')}</dt>
                      <dd>
                        {(() => {
                          const at = parseAgenticTime(pool.kpis.pool_empty_at);
                          return at ? formatInstant(at, locale) : t('quota_management.pool_not_by', { date: range.to.toLocaleDateString(locale, { month: 'short', day: 'numeric' }) });
                        })()}
                      </dd>
                    </div>
                    <div>
                      <dt>{t('quota_management.pool_kpi_first_empty')}</dt>
                      <dd>
                        {(() => {
                          const at = parseAgenticTime(pool.kpis.first_empty_at);
                          if (!at || !pool.kpis.first_empty_auth_id) return t('quota_management.pool_none_before_reset');
                          return (
                            <>
                              <span className={styles.kpiName}>{labelFor(provider)(pool.kpis.first_empty_auth_id)}</span>{' '}
                              {t('quota_management.pool_in', { duration: formatDuration(at - nowMs) })}
                            </>
                          );
                        })()}
                      </dd>
                    </div>
                    <div>
                      <dt>{t('quota_management.pool_kpi_next_reset')}</dt>
                      <dd>
                        {(() => {
                          const at = parseAgenticTime(pool.kpis.next_reset_at);
                          if (!at) return '—';
                          return `+${Math.round(pool.kpis.next_reset_gain)}% ${formatInstant(at, locale)}`;
                        })()}
                      </dd>
                    </div>
                    <div>
                      <dt>{t('quota_management.pool_kpi_burn', { lookback: query.lookback })}</dt>
                      <dd>{`${pool.kpis.burn_per_hour.toFixed(1)}%/h`}</dd>
                    </div>
                  </dl>
                </div>

                {!isCollapsed && (
                  <>
                    <PoolChart
                      recorded={pool.recorded}
                      projected={pool.projected}
                      refills={pool.refills}
                      accounts={query.accounts ? pool.accounts : undefined}
                      capacity={pool.capacity}
                      nowMs={nowMs}
                      fromMs={range.from.getTime()}
                      toMs={range.to.getTime()}
                      color={PROVIDER_COLORS[provider]}
                      mode={query.viewMode}
                      labelFor={labelFor(provider)}
                      locale={locale}
                    />
                    <div className={styles.legend}>
                      <span>{t('quota_management.pool_legend_pool')}</span>
                      <span className={styles.legendRecorded}>{t('quota_management.pool_legend_recorded')}</span>
                      <span className={styles.legendProjected}>{t('quota_management.pool_legend_projected')}</span>
                    </div>
                  </>
                )}
              </>
            )}

            {!isCollapsed && (
              <AccountRows
                provider={provider}
                accounts={accounts}
                series={pool?.accounts}
                showEmails={showEmails}
                nowMs={nowMs}
                locale={locale}
                disableControls={disableControls || state.refreshing}
                onRefresh={state.refreshAccount}
              />
            )}
          </article>
        );
      })}

      {state.available && state.loading && Object.keys(state.pools).length === 0 && (
        <div className={styles.loadingNote}>{t('quota_management.pool_loading')}</div>
      )}
    </section>
  );
}

interface AccountRowsProps {
  provider: PoolProvider;
  accounts: AgenticAccount[];
  series?: AgenticAccountSeries[];
  showEmails: boolean;
  nowMs: number;
  locale: string;
  disableControls: boolean;
  onRefresh: (authIndex: string) => Promise<void>;
}

function AccountRows(props: AccountRowsProps) {
  const { provider, accounts, showEmails, nowMs, locale, disableControls, onRefresh } = props;
  const { t } = useTranslation();
  if (accounts.length === 0) return null;
  const isCodex = provider === 'codex';
  const sorted = [...accounts].sort((a, b) => Number(a.disabled) - Number(b.disabled) || a.auth_id.localeCompare(b.auth_id));

  return (
    <table className={styles.accounts}>
      <thead>
        <tr>
          <th>{t('quota_management.pool_col_credential')}</th>
          {isCodex && <th>{t('quota_management.pool_col_plan')}</th>}
          <th>{t('quota_management.pool_col_session')}</th>
          <th>{t('quota_management.pool_col_weekly')}</th>
          {isCodex && <th>{t('quota_management.pool_col_credits')}</th>}
          <th>{t('quota_management.pool_col_polled')}</th>
          <th aria-label={t('quota_management.pool_col_actions')} />
        </tr>
      </thead>
      <tbody>
        {sorted.map((account) => {
          const session = windowById(account, ['five_hour', 'primary']);
          const weekly = windowById(account, ['seven_day', 'secondary']);
          const scoped = account.windows.filter((w) => w.model);
          const polled = parseAgenticTime(account.last_polled_at) ?? parseAgenticTime(account.observed_at);
          return (
            <tr key={account.auth_id} className={account.disabled ? styles.rowDisabled : undefined}>
              <td>
                <div className={styles.credName} title={showEmails ? account.auth_id : undefined}>
                  {displayAccountName(account, showEmails)}
                </div>
                {account.disabled && <span className={styles.badgeMuted}>{t('quota_management.pool_disabled')}</span>}
                {account.last_error && (
                  <span className={styles.badgeError} title={account.last_error}>
                    {t('quota_management.pool_error')}
                  </span>
                )}
              </td>
              {isCodex && (
                <td>
                  {account.plan ? <span className={styles.badgePlan}>{account.plan}</span> : '—'}
                </td>
              )}
              <td>
                <WindowCell window={session} nowMs={nowMs} locale={locale} />
              </td>
              <td>
                <WindowCell window={weekly} nowMs={nowMs} locale={locale} />
                {scoped.map((w) => (
                  <div key={w.id} className={styles.scopedWindow}>
                    <span className={styles.scopedLabel}>{w.model}</span>
                    <WindowCell window={w} nowMs={nowMs} locale={locale} compact />
                  </div>
                ))}
              </td>
              {isCodex && (
                <td>
                  {account.credits
                    ? `${account.credits.available} ${t('quota_management.pool_credits_available')}${account.credits.balance ? ` · ${account.credits.balance}` : ''}`
                    : '—'}
                </td>
              )}
              <td className={styles.muted}>{polled ? formatRelativePast(polled, nowMs) : '—'}</td>
              <td>
                <button
                  type="button"
                  className={styles.iconButton}
                  aria-label={t('quota_management.pool_refresh_credential')}
                  title={t('quota_management.pool_refresh_credential')}
                  disabled={disableControls || account.disabled}
                  onClick={() => void onRefresh(account.auth_index || account.auth_id)}
                >
                  <IconRefreshCw size={13} />
                </button>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function WindowCell({ window, nowMs, locale, compact }: { window?: AgenticWindow; nowMs: number; locale: string; compact?: boolean }) {
  const { t } = useTranslation();
  const remaining = remainingOf(window);
  if (remaining === null || !window) return <span className={styles.muted}>—</span>;
  const resetAt = parseAgenticTime(window.resets_at);
  const pct = Math.round(remaining);
  return (
    <div className={compact ? styles.windowCompact : styles.windowCell}>
      <div className={styles.meter} aria-hidden="true">
        <span style={{ width: `${pct}%` }} />
      </div>
      <span className={pct < 10 ? styles.windowLow : styles.windowValue}>
        {t('quota_management.pool_left', { percent: pct })}
      </span>
      {resetAt && (
        <span className={styles.muted}>
          {resetAt > nowMs
            ? t('quota_management.pool_resets', { date: formatDate(resetAt, locale), duration: formatDuration(resetAt - nowMs) })
            : t('quota_management.pool_reset_due')}
        </span>
      )}
    </div>
  );
}
