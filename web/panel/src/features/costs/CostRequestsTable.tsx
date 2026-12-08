/**
 * Requests with attribution: who sent it (client, key, account, session),
 * what it ran, and what it cost. Sibling of RequestsTable so the Requests
 * page keeps its latency columns; both open the same drawer.
 */

import { useTranslation } from 'react-i18next';
import { parseClickHouseTime, type AgenticRequestRow } from '@/services/api/agenticRequests';
import { accountLabel, formatClock, formatCompact, formatUsd, rowCost } from '@/features/requests/format';
import tableStyles from '@/features/requests/Requests.module.scss';
import styles from './Costs.module.scss';

interface CostRequestsTableProps {
  rows: AgenticRequestRow[];
  showEmails: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  withDate: boolean;
  keyName: (hash: string) => string;
  locale?: string;
}

export function CostRequestsTable({ rows, showEmails, selectedId, onSelect, withDate, keyName, locale }: CostRequestsTableProps) {
  const { t } = useTranslation();

  return (
    <div className={tableStyles.tableWrap}>
      <table className={tableStyles.table}>
        <thead>
          <tr>
            <th>{t('costs.col_time')}</th>
            <th>{t('costs.col_client')}</th>
            <th>{t('costs.col_key')}</th>
            <th>{t('costs.col_account')}</th>
            <th>{t('costs.col_session')}</th>
            <th>{t('costs.col_model')}</th>
            <th className={tableStyles.num}>{t('costs.col_tokens')}</th>
            <th className={tableStyles.num}>{t('costs.col_cost')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const ts = parseClickHouseTime(row.ts);
            const selected = row.request_id === selectedId;
            const cost = rowCost(row);
            const tokens = row.input_tokens + row.output_tokens + row.cache_read_tokens + row.cache_write_tokens;
            return (
              <tr
                key={row.request_id}
                className={selected ? tableStyles.rowSelected : tableStyles.row}
                tabIndex={0}
                onClick={() => onSelect(row.request_id)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onSelect(row.request_id);
                  }
                }}
                aria-selected={selected}
              >
                <td className={tableStyles.mono}>{ts === null ? row.ts : formatClock(ts, locale, withDate)}</td>
                <td className={styles.clientCell} title={row.client || undefined}>
                  {row.client || <span className={tableStyles.muted}>—</span>}
                </td>
                <td className={tableStyles.mono} title={row.api_key_hash || undefined}>
                  {row.api_key_hash ? keyName(row.api_key_hash) : <span className={tableStyles.muted}>—</span>}
                </td>
                <td className={tableStyles.account} title={showEmails ? row.auth_email || row.auth_id : undefined}>
                  {accountLabel(row, showEmails)}
                </td>
                <td className={`${tableStyles.mono} ${styles.sessionCell}`} title={row.session_id || undefined}>
                  {row.session_id ? row.session_id.slice(0, 12) : <span className={tableStyles.muted}>—</span>}
                </td>
                <td className={tableStyles.model} title={row.alias && row.alias !== row.model ? row.alias : undefined}>
                  {row.model || <span className={tableStyles.muted}>{row.path}</span>}
                  {row.failed ? <span className={`${tableStyles.statusChip} ${tableStyles.statusBad} ${styles.failedChip}`}>{row.status || t('requests.status_failed')}</span> : null}
                </td>
                <td
                  className={tableStyles.num}
                  title={`${formatCompact(row.input_tokens)} in · ${formatCompact(row.output_tokens)} out · ${formatCompact(row.cache_read_tokens)} cache read · ${formatCompact(row.cache_write_tokens)} cache write`}
                >
                  {formatCompact(tokens)}
                </td>
                <td className={`${tableStyles.num} ${cost === null ? tableStyles.muted : styles.costCell}`}>
                  {cost === null ? t('costs.unpriced_mark') : formatUsd(cost)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
