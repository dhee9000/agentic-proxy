/**
 * Models / Clients side column: share bars of tokens for the period.
 * Model rows reuse the trend chart's slot colours so identity carries across.
 */

import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatCompactNumber, formatPercent } from '@/utils/format';
import type { UsageShare } from '@/services/api/dashboardUsage';
import { sharePercents } from '../metrics';
import { seriesClass } from './seriesColor';
import chartStyles from './TokenTrendChart.module.scss';
import styles from '../dashboard.module.scss';

export interface ShareListProps {
  models: UsageShare[];
  clients: UsageShare[];
  /** Trend series order, so a model's bar matches its area colour. */
  series: string[];
}

type Tab = 'models' | 'clients';
const MAX_ROWS = 8;

export function ShareList({ models, clients, series }: ShareListProps) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>('models');

  const rows = useMemo(() => {
    const source = tab === 'models' ? models : clients;
    return sharePercents(source.map((s) => ({ name: s.name, value: s.total_tokens }))).slice(0, MAX_ROWS);
  }, [tab, models, clients]);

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
          {rows.map((row) => (
            <li key={row.name} className={`${styles.shareRow} ${chartStyles.chart} ${slotFor(row.name)}`}>
              <span className={styles.shareName} title={row.name}>
                {row.name === 'unattributed' ? t('dashboard_v2.client_unattributed') : row.name}
              </span>
              <span className={styles.shareValue}>{formatCompactNumber(row.value)}</span>
              <span className={styles.sharePercent}>{formatPercent(row.percent, 0)}</span>
              <span className={styles.shareBar} aria-hidden="true">
                <i
                  className={`${styles.shareFill} ${tab === 'models' ? styles.shareFillSeries : ''}`}
                  style={{ width: `${Math.max(1, row.percent)}%` }}
                />
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
