/**
 * Models / Clients side column: share bars of tokens for the period with a
 * small sparkline per row. Model rows reuse the trend chart's slot colours
 * so identity carries across.
 */

import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatCompactNumber, formatPercent } from '@/utils/format';
import type { UsageShare, UsageTrendPoint } from '@/services/api/dashboardUsage';
import { rowSeries, sharePercents } from '../metrics';
import { seriesClass } from './seriesColor';
import { Sparkline } from './Sparkline';
import chartStyles from './TokenTrendChart.module.scss';
import styles from '../dashboard.module.scss';

export interface ShareListProps {
  models: UsageShare[];
  clients: UsageShare[];
  /** Trend series order, so a model's bar matches its area colour. */
  series: string[];
  trend: UsageTrendPoint[];
}

type Tab = 'models' | 'clients';
const MAX_ROWS = 8;

export function ShareList({ models, clients, series, trend }: ShareListProps) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>('models');

  const rows = useMemo(() => {
    const source = tab === 'models' ? models : clients;
    return sharePercents(source.map((s) => ({ name: s.name, value: s.total_tokens })))
      .slice(0, MAX_ROWS)
      .map((row) => ({ ...row, spark: rowSeries(trend, tab, row.name) }));
  }, [tab, models, clients, trend]);

  const slotFor = (name: string): string => {
    if (tab !== 'models') return '';
    const index = series.indexOf(name);
    return index < 0 ? chartStyles.seriesOther : seriesClass(index, name);
  };

  return (
    <div className={styles.shareList}>
      <div className={styles.tabs} role="tablist">
        {(['models', 'clients'] as const).map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={`${styles.tab} ${tab === key ? styles.tabActive : ''}`}
            onClick={() => setTab(key)}
          >
            {t(`dashboard_v2.tab_${key}`)}
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className={styles.empty}>{t('dashboard_v2.empty_period')}</p>
      ) : (
        <ul className={styles.shareRows}>
          {rows.map((row) => {
            const label = row.name === 'unattributed' ? t('dashboard_v2.client_unattributed') : row.name;
            return (
              <li key={row.name} className={`${styles.shareRow} ${chartStyles.chart} ${slotFor(row.name)}`}>
                <span className={styles.shareName} title={row.name}>
                  {label}
                </span>
                <Sparkline
                  points={row.spark}
                  color={tab === 'models' ? 'var(--series-color)' : undefined}
                  ariaLabel={t('dashboard_v2.row_spark_label', { name: label })}
                  className={styles.shareSpark}
                />
                <span className={styles.shareValue}>{formatCompactNumber(row.value)}</span>
                <span className={styles.sharePercent}>{formatPercent(row.percent, 0)}</span>
                <span className={styles.shareBar} aria-hidden="true">
                  <i
                    className={`${styles.shareFill} ${tab === 'models' ? styles.shareFillSeries : ''}`}
                    style={{ width: `${Math.max(1, row.percent)}%` }}
                  />
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
