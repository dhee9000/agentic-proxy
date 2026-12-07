/**
 * Sessions active in the last 15 minutes: model, serving credential,
 * requests and tokens. Credential identities honour the shared "Show emails"
 * preference.
 */

import { useTranslation } from 'react-i18next';
import { formatCompactNumber } from '@/utils/format';
import { maskIdentity } from '@/features/quota/pooled/mask';
import type { AgenticSession } from '@/services/api/agenticObservability';
import { parseAgenticTime } from '@/services/api/agenticQuota';
import { formatRelativePast } from '@/features/observability/format';
import styles from '../dashboard.module.scss';

export interface LiveSessionsProps {
  sessions: AgenticSession[];
  showEmails: boolean;
  nowMs: number;
  /** Resolves a credential id to its email or nickname when known. */
  labelFor: (authId: string) => string;
}

const MAX_ROWS = 8;

export function LiveSessions({ sessions, showEmails, nowMs, labelFor }: LiveSessionsProps) {
  const { t } = useTranslation();

  if (sessions.length === 0) {
    return <p className={styles.empty}>{t('dashboard_v2.live_empty')}</p>;
  }

  return (
    <table className={styles.liveTable}>
      <thead>
        <tr>
          <th scope="col">{t('dashboard_v2.col_model')}</th>
          <th scope="col">{t('dashboard_v2.col_account')}</th>
          <th scope="col" className={styles.num}>
            {t('dashboard_v2.col_requests')}
          </th>
          <th scope="col" className={styles.num}>
            {t('dashboard_v2.col_tokens')}
          </th>
          <th scope="col" className={styles.num}>
            {t('dashboard_v2.col_last_seen')}
          </th>
        </tr>
      </thead>
      <tbody>
        {sessions.slice(0, MAX_ROWS).map((session) => {
          const identity = labelFor(session.auth_id) || session.auth_id;
          const tokens =
            session.input_tokens + session.output_tokens + session.cache_read_tokens + session.cache_write_tokens;
          const seen = parseAgenticTime(session.last_seen);
          return (
            <tr key={`${session.provider}|${session.session_id}`}>
              <td className={styles.cellModel} title={session.model}>
                {session.model || '—'}
              </td>
              <td className={styles.cellAccount} title={showEmails ? identity : undefined}>
                {showEmails ? identity : maskIdentity(identity)}
              </td>
              <td className={styles.num}>
                {session.requests.toLocaleString()}
                {session.failures > 0 && (
                  <span className={styles.cellFailed}> · {session.failures} {t('dashboard_v2.failed_short')}</span>
                )}
              </td>
              <td className={styles.num}>{formatCompactNumber(tokens)}</td>
              <td className={`${styles.num} ${styles.cellMuted}`}>
                {seen === null ? '—' : formatRelativePast(seen, nowMs)}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
