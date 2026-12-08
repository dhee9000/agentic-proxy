/**
 * Side rail of the most recent finished requests, newest first.
 */

import { useTranslation } from 'react-i18next';
import { maskIdentity } from '@/features/quota/pooled/mask';
import { formatClock, formatMs } from '@/features/requests/format';
import { formatCompact } from '@/utils/agenticFormat';
import type { StoredEvent } from './flow';
import tableStyles from '@/features/requests/Requests.module.scss';
import styles from './Live.module.scss';

export const RAIL_ROWS = 40;

export interface EventRailProps {
  events: StoredEvent[];
  showEmails: boolean;
}

export function EventRail({ events, showEmails }: EventRailProps) {
  const { t, i18n } = useTranslation();
  const rows = events
    .filter((entry) => entry.event.type === 'request_end')
    .slice(-RAIL_ROWS)
    .reverse();

  if (rows.length === 0) {
    return <p className={tableStyles.emptyNote}>{t('live.rail_empty')}</p>;
  }

  return (
    <div className={styles.railScroll}>
      <table className={styles.railTable}>
        <thead>
          <tr>
            <th scope="col">{t('live.col_time')}</th>
            <th scope="col">{t('live.col_client')}</th>
            <th scope="col">{t('live.col_model')}</th>
            <th scope="col">{t('live.col_account')}</th>
            <th scope="col">{t('live.col_status')}</th>
            <th scope="col" className={styles.num}>
              {t('live.col_latency')}
            </th>
            <th scope="col" className={styles.num}>
              {t('live.col_tokens')}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ event, atMs }) => {
            const identity = event.auth_email || event.auth_id;
            const account = identity ? (showEmails ? identity : maskIdentity(identity)) : '—';
            const tokens = event.input_tokens + event.output_tokens + event.cache_read_tokens + event.cache_write_tokens;
            const tone = event.failed || event.status >= 500 ? tableStyles.statusBad : event.status >= 400 ? tableStyles.statusWarn : tableStyles.statusOk;
            return (
              <tr key={`${event.type}|${event.request_id}`}>
                <td className={styles.cellTime}>{formatClock(atMs, i18n.language)}</td>
                <td className={styles.cellMono} title={event.api_key_hash || undefined}>
                  {event.client}
                </td>
                <td className={styles.cellModel} title={event.model}>
                  {event.model}
                </td>
                <td className={styles.cellAccount} title={showEmails ? identity : undefined}>
                  {account}
                </td>
                <td>
                  <span className={`${tableStyles.statusChip} ${tone}`} title={event.failure_code || undefined}>
                    {event.status || (event.failed ? t('live.failed') : '—')}
                  </span>
                </td>
                <td className={styles.num}>{formatMs(event.latency_ms)}</td>
                <td className={styles.num}>{tokens > 0 ? formatCompact(tokens) : '—'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
