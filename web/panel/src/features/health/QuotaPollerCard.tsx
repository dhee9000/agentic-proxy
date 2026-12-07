/**
 * Quota Poller card: how many accounts the poller tracks, when each provider
 * was last polled, and any account whose last poll failed.
 */

import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useNow } from '@/hooks/useNow';
import type { SectionState } from '@/hooks/useAgenticSection';
import { maskIdentity } from '@/features/quota/pooled/mask';
import { parseAgenticTime, type AgenticAccount, type AgenticAccountsResponse } from '@/services/api/agenticQuota';
import { formatRelativePast, tidyGoDuration } from '@/utils/agenticFormat';
import styles from './HubHealth.module.scss';

export interface QuotaPollerCardProps {
  state: SectionState<AgenticAccountsResponse>;
  showEmails: boolean;
}

interface ProviderRow {
  provider: string;
  accounts: number;
  disabled: number;
  lastPolledMs: number | null;
  errors: number;
}

function accountName(account: AgenticAccount, showEmails: boolean): string {
  if (account.nickname) return account.nickname;
  const raw = account.email || account.auth_id;
  return showEmails ? raw : maskIdentity(raw);
}

export function QuotaPollerCard({ state, showEmails }: QuotaPollerCardProps) {
  const { t } = useTranslation();
  const nowMs = useNow();
  const accounts = useMemo(() => state.data?.accounts ?? [], [state.data]);

  const rows = useMemo<ProviderRow[]>(() => {
    const byProvider = new Map<string, ProviderRow>();
    accounts.forEach((account) => {
      const row = byProvider.get(account.provider) ?? {
        provider: account.provider,
        accounts: 0,
        disabled: 0,
        lastPolledMs: null,
        errors: 0,
      };
      row.accounts += 1;
      if (account.disabled) row.disabled += 1;
      if (account.last_error) row.errors += 1;
      const polled = parseAgenticTime(account.last_polled_at);
      if (polled && (row.lastPolledMs === null || polled > row.lastPolledMs)) row.lastPolledMs = polled;
      byProvider.set(account.provider, row);
    });
    return [...byProvider.values()].sort((a, b) => a.provider.localeCompare(b.provider));
  }, [accounts]);

  const failing = accounts.filter((account) => account.last_error);
  const errorCount = failing.length;

  let pillClass = styles.pillMuted;
  let pillLabel = t('health.poller_idle');
  if (state.available && accounts.length > 0) {
    pillClass = errorCount > 0 ? styles.pillWarn : styles.pillOk;
    pillLabel = errorCount > 0 ? t('health.poller_errors', { count: errorCount }) : t('health.poller_ok');
  }

  return (
    <section className={styles.card} aria-label={t('health.poller_section')}>
      <header className={styles.cardHeader}>
        <div className={styles.cardTitle}>
          <h2>{t('health.poller_section')}</h2>
          {state.available && <span className={pillClass}>{pillLabel}</span>}
        </div>
        {state.data && (
          <span className={styles.cardSub}>
            {t('health.poller_interval', { interval: tidyGoDuration(state.data.poll_interval) })}
          </span>
        )}
      </header>

      {state.error && (
        <div className={styles.errorLine} role="alert">
          {t('health.section_error', { message: state.error })}
        </div>
      )}
      {state.available === false && <p className={styles.disabledNote}>{t('health.unavailable')}</p>}
      {state.available === null && !state.error && <p className={styles.loadingNote}>{t('health.loading')}</p>}

      {state.available && accounts.length === 0 && (
        <p className={styles.emptyNote}>{t('health.poller_empty')}</p>
      )}

      {rows.length > 0 && (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>{t('health.poller_col_provider')}</th>
                <th className={styles.num}>{t('health.poller_col_accounts')}</th>
                <th>{t('health.poller_col_last_poll')}</th>
                <th className={styles.num}>{t('health.poller_col_errors')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.provider}>
                  <td className={styles.mono}>{row.provider}</td>
                  <td className={styles.num}>
                    {row.accounts}
                    {row.disabled > 0 && (
                      <span className={styles.muted}> {t('health.poller_disabled', { count: row.disabled })}</span>
                    )}
                  </td>
                  <td className={styles.muted}>
                    {row.lastPolledMs ? formatRelativePast(row.lastPolledMs, nowMs) : t('health.never')}
                  </td>
                  <td className={`${styles.num} ${row.errors > 0 ? styles.bad : styles.muted}`}>{row.errors}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {failing.length > 0 && (
        <ul className={styles.errorList}>
          {failing.map((account) => (
            <li key={account.auth_id}>
              <span className={styles.credName} title={showEmails ? account.auth_id : undefined}>
                {accountName(account, showEmails)}
              </span>
              <span className={styles.errorText} title={account.last_error}>
                {account.last_error}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
