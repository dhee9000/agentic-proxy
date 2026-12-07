/**
 * One compact row per subscription credential: 5-hour and 7-day windows
 * with time to reset. Emails are masked unless the shared preference is on.
 */

import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { maskIdentity } from '@/features/quota/pooled/mask';
import type { AgenticAccount } from '@/services/api/agenticQuota';
import { credentialState, formatTimeLeft, isSubscriptionAccount, pickWindow } from '../metrics';
import { providerLabel } from '../utils';
import styles from '../dashboard.module.scss';

export interface QuotaStripProps {
  accounts: AgenticAccount[];
  showEmails: boolean;
  nowMs: number;
}

function usageTone(percent: number): string {
  if (percent >= 100) return styles.quotaFillBlocked;
  if (percent >= 80) return styles.quotaFillHigh;
  return '';
}

export function QuotaStrip({ accounts, showEmails, nowMs }: QuotaStripProps) {
  const { t } = useTranslation();
  const rows = accounts.filter(isSubscriptionAccount);

  if (rows.length === 0) {
    return <p className={styles.empty}>{t('dashboard_v2.quota_empty')}</p>;
  }

  return (
    <ul className={styles.quotaRows}>
      {rows.map((account) => {
        const state = credentialState(account);
        const session = pickWindow(account.windows, 'session');
        const weekly = pickWindow(account.windows, 'weekly');
        const identity = account.nickname || account.email || account.auth_id;
        const label = showEmails ? identity : maskIdentity(identity);
        return (
          <li key={account.auth_id} className={styles.quotaRow}>
            <span className={styles.quotaIdentity}>
              <i
                className={`${styles.stateDot} ${styles[`state_${state}`]}`}
                aria-label={t(`dashboard_v2.state_${state}`)}
              />
              <span className={styles.quotaProvider}>{providerLabel(account.provider, '')}</span>
              <Link to="/quota" className={styles.quotaName} title={label}>
                {label}
              </Link>
            </span>
            {[
              { key: 'session', window: session, label: t('dashboard_v2.window_5h') },
              { key: 'weekly', window: weekly, label: t('dashboard_v2.window_7d') },
            ].map(({ key, window, label: windowLabel }) => (
              <span key={key} className={styles.quotaWindow}>
                <span className={styles.quotaWindowLabel}>{windowLabel}</span>
                <span className={styles.quotaBar} aria-hidden="true">
                  {window && (
                    <i
                      className={`${styles.quotaFill} ${usageTone(window.usedPercent)}`}
                      style={{ width: `${window.usedPercent}%` }}
                    />
                  )}
                </span>
                <span className={styles.quotaPercent}>
                  {window ? `${Math.round(window.usedPercent)}%` : '—'}
                </span>
                <span className={styles.quotaReset}>
                  {window ? formatTimeLeft(window.resetsAtMs, nowMs) : ''}
                </span>
              </span>
            ))}
          </li>
        );
      })}
    </ul>
  );
}
