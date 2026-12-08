/**
 * Dense request table (40px rows). Clicking a row opens the detail drawer.
 */

import { useTranslation } from 'react-i18next';
import { parseClickHouseTime, type AgenticRequestRow } from '@/services/api/agenticRequests';
import { accountLabel, formatClock, formatCompact, formatMs, formatUsd, rowCost, statusTone } from './format';
import styles from './Requests.module.scss';

interface RequestsTableProps {
  rows: AgenticRequestRow[];
  showEmails: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  withDate: boolean;
  locale?: string;
}

const TONE_CLASS = {
  ok: styles.statusOk,
  warn: styles.statusWarn,
  bad: styles.statusBad,
  muted: styles.statusMuted,
} as const;

export function RequestsTable({ rows, showEmails, selectedId, onSelect, withDate, locale }: RequestsTableProps) {
  const { t } = useTranslation();

  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th>{t('requests.col_time')}</th>
            <th>{t('requests.col_status')}</th>
            <th>{t('requests.col_provider')}</th>
            <th>{t('requests.col_account')}</th>
            <th>{t('requests.col_model')}</th>
            <th className={styles.num}>{t('requests.col_latency')}</th>
            <th className={styles.num}>{t('requests.col_ttft')}</th>
            <th className={styles.num}>{t('requests.col_tokens_in')}</th>
            <th className={styles.num}>{t('requests.col_tokens_out')}</th>
            <th className={styles.num}>{t('requests.col_tokens_cache')}</th>
            <th className={styles.num}>{t('requests.col_cost')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const ts = parseClickHouseTime(row.ts);
            const tone = statusTone(row);
            const selected = row.request_id === selectedId;
            return (
              <tr
                key={row.request_id}
                className={selected ? styles.rowSelected : styles.row}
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
                <td className={styles.mono}>{ts === null ? row.ts : formatClock(ts, locale, withDate)}</td>
                <td>
                  <span className={`${styles.statusChip} ${TONE_CLASS[tone]}`}>
                    {row.status || (row.failed ? t('requests.status_failed') : '—')}
                  </span>
                  {row.transport === 'stream' || row.transport === 'ws' ? (
                    <span className={styles.transport}>{row.transport}</span>
                  ) : null}
                </td>
                <td>{row.provider || <span className={styles.muted}>—</span>}</td>
                <td className={styles.account} title={showEmails ? row.auth_email || row.auth_id : undefined}>
                  {accountLabel(row, showEmails)}
                </td>
                <td className={styles.model} title={row.alias && row.alias !== row.model ? row.alias : undefined}>
                  {row.model || <span className={styles.muted}>{row.path}</span>}
                </td>
                <td className={styles.num}>{formatMs(row.latency_ms)}</td>
                <td className={styles.num}>{formatMs(row.ttft_ms)}</td>
                <td className={styles.num}>{formatCompact(row.input_tokens)}</td>
                <td className={styles.num}>{formatCompact(row.output_tokens)}</td>
                <td className={styles.num} title={`${row.cache_read_tokens} read · ${row.cache_write_tokens} write`}>
                  {formatCompact(row.cache_read_tokens + row.cache_write_tokens)}
                </td>
                <td className={`${styles.num} ${rowCost(row) === null ? styles.muted : ''}`}>
                  {rowCost(row) === null ? '—' : formatUsd(rowCost(row))}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
