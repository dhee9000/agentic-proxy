/**
 * Breakdown table with Model / Client / Key / Provider tabs: tokens,
 * requests, share of tokens, and delta versus the previous period.
 */

import { useTranslation } from 'react-i18next';
import type { AgenticInsightsBreakdown, BreakdownDimension } from '@/services/api/agenticRequests';
import { maskIdentity } from '@/features/quota/pooled/mask';
import { deltaRatio, formatCompact, formatDelta, formatMs, formatPercent, keyLabel } from '@/features/requests/format';
import { BREAKDOWN_TABS } from './palette';
import type { Loadable } from './useInsights';
import styles from './Insights.module.scss';
import tableStyles from '@/features/requests/Requests.module.scss';

interface BreakdownTableProps {
  state: Loadable<AgenticInsightsBreakdown>;
  dimension: BreakdownDimension;
  onDimension: (next: BreakdownDimension) => void;
  showEmails: boolean;
}

export function BreakdownTable({ state, dimension, onDimension, showEmails }: BreakdownTableProps) {
  const { t } = useTranslation();
  const rows = state.data?.rows ?? [];

  const label = (key: string) => {
    if (!key) return t('insights.unknown');
    if (dimension === 'key') return keyLabel(key);
    if (dimension === 'model' || dimension === 'provider' || dimension === 'client') return key;
    return showEmails ? key : maskIdentity(key);
  };

  return (
    <section className={tableStyles.card} aria-label={t('insights.breakdown_title')}>
      <header className={tableStyles.cardHeader}>
        <h2>{t('insights.breakdown_title')}</h2>
        <div className={tableStyles.segment} role="tablist">
          {BREAKDOWN_TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={tab === dimension}
              className={tab === dimension ? tableStyles.segmentActive : tableStyles.segmentButton}
              onClick={() => onDimension(tab)}
            >
              {t(`insights.tab_${tab}`)}
            </button>
          ))}
        </div>
      </header>
      {state.error && (
        <div className={tableStyles.errorLine} role="alert">
          {state.error}
        </div>
      )}
      {state.loading && rows.length === 0 && <p className={tableStyles.loadingNote}>{t('insights.loading')}</p>}
      {!state.loading && !state.error && state.data && rows.length === 0 && (
        <p className={tableStyles.emptyNote}>{t('insights.breakdown_empty')}</p>
      )}
      {rows.length > 0 && (
        <div className={tableStyles.tableWrap}>
          <table className={tableStyles.table}>
            <thead>
              <tr>
                <th>{t(`insights.tab_${dimension}`)}</th>
                <th className={tableStyles.num}>{t('insights.col_tokens')}</th>
                <th className={tableStyles.num}>{t('insights.col_requests')}</th>
                <th className={tableStyles.num}>{t('insights.col_failed')}</th>
                <th className={tableStyles.num}>{t('insights.col_p95')}</th>
                <th className={styles.shareCol}>{t('insights.col_share')}</th>
                <th className={tableStyles.num}>{t('insights.col_delta')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const delta = deltaRatio(row.tokens, row.prev_tokens);
                return (
                  <tr key={row.key || '∅'}>
                    <td className={styles.keyCell} title={row.key}>
                      {label(row.key)}
                    </td>
                    <td className={tableStyles.num}>{formatCompact(row.tokens)}</td>
                    <td className={tableStyles.num}>{formatCompact(row.requests)}</td>
                    <td className={`${tableStyles.num} ${row.failed_requests > 0 ? styles.bad : tableStyles.muted}`}>
                      {row.failed_requests > 0 ? formatCompact(row.failed_requests) : '0'}
                    </td>
                    <td className={tableStyles.num}>{formatMs(row.latency_p95)}</td>
                    <td className={styles.shareCol}>
                      <span className={styles.shareBar}>
                        <span style={{ width: `${Math.max(1, Math.round(row.share * 100))}%` }} />
                      </span>
                      <span className={styles.shareValue}>{formatPercent(row.share)}</span>
                    </td>
                    <td className={`${tableStyles.num} ${delta === null ? tableStyles.muted : ''}`}>{formatDelta(delta)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
