/**
 * Attribution table with Model / Client / Key / Account / Provider tabs:
 * estimated cost, share bar, requests, tokens and cost per request.
 */

import { useTranslation } from 'react-i18next';
import type { AgenticCostsBreakdown, CostDimension } from '@/services/api/agenticRequests';
import { maskIdentity } from '@/features/quota/pooled/mask';
import { formatCompact, formatPercent, formatUsd } from '@/features/requests/format';
import type { Loadable } from '@/features/insights/useInsights';
import { COST_DIMENSIONS, perRequest } from './stack';
import insightStyles from '@/features/insights/Insights.module.scss';
import tableStyles from '@/features/requests/Requests.module.scss';
import styles from './Costs.module.scss';

interface CostBreakdownTableProps {
  state: Loadable<AgenticCostsBreakdown>;
  dimension: CostDimension;
  onDimension: (next: CostDimension) => void;
  showEmails: boolean;
  keyName: (hash: string) => string;
}

export function CostBreakdownTable({ state, dimension, onDimension, showEmails, keyName }: CostBreakdownTableProps) {
  const { t } = useTranslation();
  const rows = state.data?.rows ?? [];

  const label = (key: string) => {
    if (!key) return t('costs.unknown');
    if (dimension === 'key') return keyName(key);
    if (dimension === 'auth') return showEmails ? key : maskIdentity(key);
    return key;
  };

  return (
    <section className={tableStyles.card} aria-label={t('costs.breakdown_title')}>
      <header className={tableStyles.cardHeader}>
        <h2>{t('costs.breakdown_title')}</h2>
        <div className={tableStyles.segment} role="tablist">
          {COST_DIMENSIONS.map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={tab === dimension}
              className={tab === dimension ? tableStyles.segmentActive : tableStyles.segmentButton}
              onClick={() => onDimension(tab)}
            >
              {t(`costs.group_${tab}`)}
            </button>
          ))}
        </div>
      </header>
      {state.error && (
        <div className={tableStyles.errorLine} role="alert">
          {state.error}
        </div>
      )}
      {state.loading && rows.length === 0 && <p className={tableStyles.loadingNote}>{t('costs.loading')}</p>}
      {!state.loading && !state.error && state.data && rows.length === 0 && (
        <p className={tableStyles.emptyNote}>{t('costs.breakdown_empty')}</p>
      )}
      {rows.length > 0 && (
        <div className={tableStyles.tableWrap}>
          <table className={tableStyles.table}>
            <thead>
              <tr>
                <th>{t(`costs.group_${dimension}`)}</th>
                <th className={tableStyles.num}>{t('costs.col_cost')}</th>
                <th className={insightStyles.shareCol}>{t('costs.col_share')}</th>
                <th className={tableStyles.num}>{t('costs.col_requests')}</th>
                <th className={tableStyles.num}>{t('costs.col_tokens')}</th>
                <th className={tableStyles.num}>{t('costs.col_avg')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const avg = perRequest(row.usd, row.requests);
                const unpriced = row.unpriced_requests > 0;
                return (
                  <tr key={row.key || '∅'}>
                    <td className={insightStyles.keyCell} title={row.key}>
                      {label(row.key)}
                      {unpriced && (
                        <span className={styles.unpricedMark} title={t('costs.unpriced_rows', { count: row.unpriced_requests })}>
                          {t('costs.unpriced_mark')}
                        </span>
                      )}
                    </td>
                    <td className={tableStyles.num}>{formatUsd(row.usd)}</td>
                    <td className={insightStyles.shareCol}>
                      <span className={insightStyles.shareBar}>
                        <span style={{ width: `${Math.max(row.share > 0 ? 1 : 0, Math.round(row.share * 100))}%` }} />
                      </span>
                      <span className={insightStyles.shareValue}>{formatPercent(row.share)}</span>
                    </td>
                    <td className={tableStyles.num}>{formatCompact(row.requests)}</td>
                    <td className={tableStyles.num}>{formatCompact(row.tokens)}</td>
                    <td className={`${tableStyles.num} ${avg === null ? tableStyles.muted : ''}`}>{formatUsd(avg)}</td>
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
