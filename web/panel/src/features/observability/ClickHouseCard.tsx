/**
 * ClickHouse sink status card: connection, queue, spool, last flush, last
 * error, totals, plus the "Replay spool" action.
 */

import { useTranslation } from 'react-i18next';
import { IconRefreshCw } from '@/components/ui/icons';
import { useNow } from '@/hooks/useNow';
import { parseAgenticTime } from '@/services/api/agenticQuota';
import type { AgenticClickHouseStatus } from '@/services/api/agenticObservability';
import type { SectionState } from './useObservability';
import { formatBytes, formatCompact, formatRelativePast, hostOf } from './format';
import styles from './Observability.module.scss';

export interface ClickHouseCardProps {
  state: SectionState<AgenticClickHouseStatus>;
  replaying: boolean;
  disableControls: boolean;
  onReplay: () => void;
}

export function ClickHouseCard({ state, replaying, disableControls, onReplay }: ClickHouseCardProps) {
  const { t } = useTranslation();
  const nowMs = useNow();
  const status = state.data;
  const enabled = state.available === true && !!status?.enabled;
  const sink = status?.sink;

  let pillClass = styles.pillMuted;
  let pillLabel = t('observability.ch_disabled');
  if (enabled && sink) {
    if (sink.healthy) {
      pillClass = styles.pillOk;
      pillLabel = t('observability.ch_connected');
    } else if (sink.inserted > 0 || sink.last_error) {
      pillClass = styles.pillBad;
      pillLabel = t('observability.ch_disconnected');
    } else {
      pillClass = styles.pillWarn;
      pillLabel = t('observability.ch_connecting');
    }
  }

  const lastFlush = parseAgenticTime(sink?.last_flush);
  const spoolHasData = (sink?.spool_files ?? 0) > 0 || (sink?.spool_bytes ?? 0) > 0;

  return (
    <section className={styles.card} aria-label={t('observability.ch_section')}>
      <header className={styles.cardHeader}>
        <div className={styles.cardTitle}>
          <h2>{t('observability.ch_section')}</h2>
          <span className={pillClass}>{pillLabel}</span>
          {enabled && status && (
            <span className={styles.cardSub}>
              {hostOf(status.url)}
              {status.database ? ` / ${status.database}` : ''}
            </span>
          )}
        </div>
        {enabled && (
          <div className={styles.cardActions}>
            <span className={styles.cardSub}>
              {state.updatedAt ? formatRelativePast(state.updatedAt, nowMs) : ''}
            </span>
            <button
              type="button"
              className={styles.button}
              onClick={onReplay}
              disabled={disableControls || replaying || !spoolHasData}
              title={spoolHasData ? undefined : t('observability.ch_spool_empty')}
            >
              <IconRefreshCw size={13} className={replaying ? styles.spinning : undefined} />
              {t('observability.ch_replay')}
            </button>
          </div>
        )}
      </header>

      {state.error && (
        <div className={styles.errorLine} role="alert">
          {state.error}
        </div>
      )}

      {state.available === null && !state.error && (
        <div className={styles.loadingNote}>{t('observability.loading')}</div>
      )}

      {state.available !== null && !enabled && !state.error && (
        <div className={styles.disabledNote}>
          {t('observability.ch_disabled_title')}
          <span>{t('observability.ch_disabled_desc')}</span>
        </div>
      )}

      {enabled && sink && (
        <>
          <dl className={styles.kpis}>
            <div className={sink.queued > 5000 ? styles.kpiBad : undefined}>
              <dt>{t('observability.ch_queue')}</dt>
              <dd>{formatCompact(sink.queued)}</dd>
            </div>
            <div className={spoolHasData ? styles.kpiBad : undefined}>
              <dt>{t('observability.ch_spool')}</dt>
              <dd>
                {formatBytes(sink.spool_bytes)}{' '}
                <span className={styles.kpiNote}>
                  {t('observability.ch_spool_files', { count: sink.spool_files })}
                </span>
              </dd>
            </div>
            <div>
              <dt>{t('observability.ch_last_flush')}</dt>
              <dd>{lastFlush ? formatRelativePast(lastFlush, nowMs) : t('observability.never')}</dd>
            </div>
            <div>
              <dt>{t('observability.ch_rows_sent')}</dt>
              <dd>{formatCompact(sink.inserted)}</dd>
            </div>
            <div>
              <dt>{t('observability.ch_rows_spooled')}</dt>
              <dd>{formatCompact(sink.spooled)}</dd>
            </div>
            <div className={sink.dropped > 0 ? styles.kpiBad : undefined}>
              <dt>{t('observability.ch_rows_dropped')}</dt>
              <dd>{formatCompact(sink.dropped)}</dd>
            </div>
            <div className={sink.failed > 0 && !sink.healthy ? styles.kpiBad : undefined}>
              <dt>{t('observability.ch_failures')}</dt>
              <dd>{formatCompact(sink.failed)}</dd>
            </div>
            <div>
              <dt>{t('observability.ch_pending')}</dt>
              <dd>
                {formatCompact(status?.pending_rows ?? 0)}{' '}
                <span className={styles.kpiNote}>
                  {t('observability.ch_pending_usage', { count: status?.pending_usage ?? 0 })}
                </span>
              </dd>
            </div>
          </dl>
          {sink.last_error && (
            <div className={styles.errorLine} title={sink.last_error}>
              {t('observability.ch_last_error')}: {sink.last_error}
            </div>
          )}
        </>
      )}
    </section>
  );
}
