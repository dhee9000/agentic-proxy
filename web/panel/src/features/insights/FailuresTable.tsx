/**
 * Failure causes: model, provider, cause (failure code or upstream status),
 * count, and rate against all requests for that model/provider.
 */

import { useTranslation } from 'react-i18next';
import type { AgenticInsightsFailures } from '@/services/api/agenticRequests';
import { formatCompact, formatPercent } from '@/features/requests/format';
import type { Loadable } from './useInsights';
import styles from './Insights.module.scss';
import tableStyles from '@/features/requests/Requests.module.scss';

interface FailuresTableProps {
  state: Loadable<AgenticInsightsFailures>;
}

export function FailuresTable({ state }: FailuresTableProps) {
  const { t } = useTranslation();
  const rows = state.data?.rows ?? [];

  return (
    <section className={tableStyles.card} aria-label={t('insights.failures_title')}>
      <header className={tableStyles.cardHeader}>
        <h2>{t('insights.failures_title')}</h2>
      </header>
      {state.error && (
        <div className={tableStyles.errorLine} role="alert">
          {state.error}
        </div>
      )}
      {state.loading && rows.length === 0 && <p className={tableStyles.loadingNote}>{t('insights.loading')}</p>}
      {!state.loading && !state.error && state.data && rows.length === 0 && (
        <p className={tableStyles.emptyNote}>{t('insights.failures_empty')}</p>
      )}
      {rows.length > 0 && (
        <div className={tableStyles.tableWrap}>
          <table className={tableStyles.table}>
            <thead>
              <tr>
                <th>{t('insights.col_model')}</th>
                <th>{t('insights.col_provider')}</th>
                <th>{t('insights.col_cause')}</th>
                <th className={tableStyles.num}>{t('insights.col_count')}</th>
                <th className={tableStyles.num}>{t('insights.col_rate')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={`${row.model}|${row.provider}|${row.cause}|${index}`} title={row.sample || undefined}>
                  <td>{row.model || <span className={tableStyles.muted}>{t('insights.unknown')}</span>}</td>
                  <td>{row.provider || <span className={tableStyles.muted}>—</span>}</td>
                  <td>
                    <span className={`${tableStyles.statusChip} ${tableStyles.statusBad}`}>{row.cause || '—'}</span>
                    {row.sample && <span className={styles.sample}>{row.sample}</span>}
                  </td>
                  <td className={tableStyles.num}>{formatCompact(row.count)}</td>
                  <td className={`${tableStyles.num} ${row.rate >= 0.1 ? styles.bad : ''}`}>{formatPercent(row.rate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
