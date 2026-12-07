/**
 * ClickHouse Sink card: rows per minute for the last hour as the main
 * element, one fact line about the archive, and health facts (queue, spool,
 * dropped, failures, last error) only when something is non-zero. "Replay
 * spool" appears only while the spool holds files.
 */

import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { IconRefreshCw } from '@/components/ui/icons';
import { useNow } from '@/hooks/useNow';
import type { SectionState } from '@/hooks/useAgenticSection';
import { parseAgenticTime } from '@/services/api/agenticQuota';
import type {
  AgenticArchiveStats,
  AgenticClickHouseStatus,
  AgenticThroughputPoint,
} from '@/services/api/agenticObservability';
import { formatBytes, formatCompact, formatDateTime, formatRelativePast, hostOf } from '@/utils/agenticFormat';
import styles from './HubHealth.module.scss';

export interface ClickHouseCardProps {
  state: SectionState<AgenticClickHouseStatus>;
  archive: SectionState<AgenticArchiveStats | null>;
  replaying: boolean;
  disableControls: boolean;
  onReplay: () => void;
}

type Severity = 'ok' | 'warn' | 'bad';

function severityOf(point: AgenticThroughputPoint): Severity {
  if (point.failed > 0 || point.dropped > 0) return 'bad';
  if (point.spooled > 0) return 'warn';
  return 'ok';
}

const BAR_FILL: Record<Severity, string> = {
  ok: 'var(--primary-color)',
  warn: 'var(--warning-color)',
  bad: 'var(--viz-failure)',
};

const CHART_W = 600;
const CHART_H = 96;
const BASELINE = CHART_H - 1;

interface ThroughputChartProps {
  points: AgenticThroughputPoint[];
  locale: string;
}

/** Hand-rolled SVG column chart, one bar per minute, width-independent. */
function ThroughputChart({ points, locale }: ThroughputChartProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const count = Math.max(points.length, 1);
  const slot = CHART_W / count;
  const gap = Math.min(2, slot * 0.25);
  const barW = Math.max(1, slot - gap);
  const peak = Math.max(1, ...points.map((p) => p.inserted + p.spooled + p.dropped + p.failed));
  const total = points.reduce((sum, p) => sum + p.inserted, 0);
  const gridY = [0.5, 1].map((f) => BASELINE - (BASELINE - 4) * f);

  return (
    <figure className={styles.chartFigure}>
      <svg
        className={styles.chart}
        viewBox={`0 0 ${CHART_W} ${CHART_H}`}
        preserveAspectRatio="none"
        role="img"
        aria-labelledby={titleId}
      >
        <title id={titleId}>{t('health.ch_chart_title', { count: formatCompact(total) })}</title>
        {gridY.map((y) => (
          <line key={y} x1={0} x2={CHART_W} y1={y} y2={y} className={styles.chartGrid} />
        ))}
        {points.map((point, index) => {
          const value = point.inserted + point.spooled + point.dropped + point.failed;
          const h = value > 0 ? Math.max(2, ((BASELINE - 4) * value) / peak) : 0;
          const x = index * slot + gap / 2;
          const severity = severityOf(point);
          const at = parseAgenticTime(point.at);
          const label = [
            at ? formatDateTime(at, locale) : point.at,
            t('health.ch_tip_inserted', { count: point.inserted }),
            point.spooled > 0 ? t('health.ch_tip_spooled', { count: point.spooled }) : '',
            point.dropped > 0 ? t('health.ch_tip_dropped', { count: point.dropped }) : '',
            point.failed > 0 ? t('health.ch_tip_failed', { count: point.failed }) : '',
          ]
            .filter(Boolean)
            .join(' · ');
          return (
            <g key={point.at}>
              {/* Full-height hit target so the hover tooltip works on empty minutes too. */}
              <rect x={index * slot} y={0} width={slot} height={CHART_H} fill="transparent">
                <title>{label}</title>
              </rect>
              {h > 0 && (
                <rect
                  x={x}
                  y={BASELINE - h}
                  width={barW}
                  height={h}
                  rx={Math.min(1.5, barW / 2)}
                  fill={BAR_FILL[severity]}
                  pointerEvents="none"
                />
              )}
            </g>
          );
        })}
        <line x1={0} x2={CHART_W} y1={BASELINE} y2={BASELINE} className={styles.chartBaseline} />
      </svg>
      <figcaption className={styles.chartAxis}>
        <span>{t('health.ch_axis_start')}</span>
        <span>{t('health.ch_axis_peak', { count: formatCompact(peak) })}</span>
        <span>{t('health.ch_axis_now')}</span>
      </figcaption>
    </figure>
  );
}

export function ClickHouseCard({ state, archive, replaying, disableControls, onReplay }: ClickHouseCardProps) {
  const { t, i18n } = useTranslation();
  const nowMs = useNow();
  const status = state.data;
  const enabled = state.available === true && !!status?.enabled;
  const sink = status?.sink;

  let pillClass = styles.pillMuted;
  let pillLabel = t('health.ch_disabled');
  if (enabled && sink) {
    if (sink.healthy) {
      pillClass = styles.pillOk;
      pillLabel = t('health.ch_connected');
    } else if (sink.inserted > 0 || sink.last_error) {
      pillClass = styles.pillBad;
      pillLabel = t('health.ch_disconnected');
    } else {
      pillClass = styles.pillWarn;
      pillLabel = t('health.ch_connecting');
    }
  }

  const lastFlush = parseAgenticTime(sink?.last_flush);
  const spoolFiles = sink?.spool_files ?? 0;
  const points = status?.throughput?.points ?? [];
  const stats = archive.data;
  const oldest = stats?.oldest ? parseAgenticTime(stats.oldest) : null;

  const warnings: { key: string; label: string; value: string; wide?: boolean }[] = [];
  if (sink) {
    if (sink.queued > 0) warnings.push({ key: 'queue', label: t('health.ch_queue'), value: formatCompact(sink.queued) });
    if (spoolFiles > 0 || sink.spool_bytes > 0) {
      warnings.push({
        key: 'spool',
        label: t('health.ch_spool'),
        value: `${formatBytes(sink.spool_bytes)} · ${t('health.ch_spool_files', { count: spoolFiles })}`,
      });
    }
    if (sink.dropped > 0) warnings.push({ key: 'dropped', label: t('health.ch_rows_dropped'), value: formatCompact(sink.dropped) });
    if (sink.failed > 0) warnings.push({ key: 'failed', label: t('health.ch_failures'), value: formatCompact(sink.failed) });
    if (sink.last_error) warnings.push({ key: 'error', label: t('health.ch_last_error'), value: sink.last_error, wide: true });
  }

  return (
    <section className={styles.card} aria-label={t('health.ch_section')}>
      <header className={styles.cardHeader}>
        <div className={styles.cardTitle}>
          <h2>{t('health.ch_section')}</h2>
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
              {lastFlush
                ? t('health.ch_flushed', { when: formatRelativePast(lastFlush, nowMs) })
                : t('health.ch_no_flush')}
            </span>
            {spoolFiles > 0 && (
              <button
                type="button"
                className={styles.button}
                onClick={onReplay}
                disabled={disableControls || replaying}
              >
                <IconRefreshCw size={13} className={replaying ? styles.spinning : undefined} />
                {t('health.ch_replay')}
              </button>
            )}
          </div>
        )}
      </header>

      {state.error && (
        <div className={styles.errorLine} role="alert">
          {t('health.section_error', { message: state.error })}
        </div>
      )}

      {state.available === null && !state.error && <p className={styles.loadingNote}>{t('health.loading')}</p>}

      {state.available !== null && !enabled && !state.error && (
        <p className={styles.disabledNote}>
          {t('health.ch_disabled_title')}
          <span>{t('health.ch_disabled_desc')}</span>
        </p>
      )}

      {enabled && sink && (
        <>
          <ThroughputChart points={points} locale={i18n.language} />
          <div className={styles.chartLegend}>
            <span>
              <i style={{ background: BAR_FILL.ok }} />
              {t('health.ch_legend_inserted')}
            </span>
            <span>
              <i style={{ background: BAR_FILL.warn }} />
              {t('health.ch_legend_spooled')}
            </span>
            <span>
              <i style={{ background: BAR_FILL.bad }} />
              {t('health.ch_legend_failed')}
            </span>
          </div>

          <dl className={styles.facts}>
            <div>
              <dt>{t('health.ch_archive_rows')}</dt>
              <dd>{stats ? formatCompact(stats.rows) : archive.available === null ? '…' : '—'}</dd>
            </div>
            <div>
              <dt>{t('health.ch_archive_size')}</dt>
              <dd>{stats ? formatBytes(stats.bytes_on_disk) : '—'}</dd>
            </div>
            <div>
              <dt>{t('health.ch_archive_oldest')}</dt>
              <dd>{oldest ? formatDateTime(oldest, i18n.language) : '—'}</dd>
            </div>
            <div>
              <dt>{t('health.ch_rows_sent')}</dt>
              <dd>{formatCompact(sink.inserted)}</dd>
            </div>
            {(status?.pending_rows ?? 0) > 0 && (
              <div>
                <dt>{t('health.ch_pending')}</dt>
                <dd>{formatCompact(status?.pending_rows ?? 0)}</dd>
              </div>
            )}
          </dl>

          {warnings.length > 0 && (
            <dl className={styles.warnStrip} role="status">
              {warnings.map((item) => (
                <div key={item.key} className={item.wide ? styles.warnStripError : undefined} title={item.value}>
                  <dt>{item.label}</dt>
                  <dd>{item.value}</dd>
                </div>
              ))}
            </dl>
          )}
        </>
      )}
    </section>
  );
}
