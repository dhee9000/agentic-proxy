/**
 * Stacked area "tokens by model" over time. Hand-rolled SVG like PoolChart so
 * the single-file panel does not grow a chart dependency. Top six models get
 * fixed categorical hues by total-token rank; the rest fold into "Other".
 * Crosshair + tooltip on hover; legend always present.
 */

import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { parseClickHouseTime, type AgenticSeriesRow } from '@/services/api/agenticRequests';
import { formatCompact } from '@/features/requests/format';
import { MAX_SERIES, OTHER_KEY, seriesColor } from './palette';

/** Rows archived without a model name (failed before routing). */
const UNKNOWN_KEY = '\u0000unknown';
import { useIsDark } from './useIsDark';
import styles from './Insights.module.scss';

interface TokensByModelChartProps {
  rows: AgenticSeriesRow[];
  bucketSeconds: number;
  fromMs: number;
  toMs: number;
  locale?: string;
}

const WIDTH = 1000;
const HEIGHT = 300;
const PAD = { top: 20, right: 16, bottom: 32, left: 56 };

interface Stack {
  buckets: number[];
  models: string[];
  /** values[modelIndex][bucketIndex] */
  values: number[][];
  totals: number[];
}

function buildStack(rows: AgenticSeriesRow[], bucketSeconds: number, fromMs: number, toMs: number): Stack {
  const bucketMs = bucketSeconds * 1000;
  const start = Math.floor(fromMs / bucketMs) * bucketMs;
  const buckets: number[] = [];
  for (let t = start; t <= toMs; t += bucketMs) buckets.push(t);
  const index = new Map<number, number>();
  buckets.forEach((t, i) => index.set(t, i));

  const perModel = new Map<string, number>();
  rows.forEach((row) => perModel.set(row.model || UNKNOWN_KEY, (perModel.get(row.model || UNKNOWN_KEY) ?? 0) + row.tokens));
  const ranked = [...perModel.entries()].sort((a, b) => b[1] - a[1]).map(([model]) => model);
  const models = ranked.slice(0, MAX_SERIES);
  if (ranked.length > MAX_SERIES) models.push(OTHER_KEY);
  const slot = new Map<string, number>();
  ranked.forEach((model, i) => slot.set(model, i < MAX_SERIES ? i : models.length - 1));

  const values = models.map(() => buckets.map(() => 0));
  rows.forEach((row) => {
    const t = parseClickHouseTime(row.bucket);
    if (t === null) return;
    const bi = index.get(Math.floor(t / bucketMs) * bucketMs);
    const mi = slot.get(row.model || UNKNOWN_KEY);
    if (bi === undefined || mi === undefined) return;
    values[mi][bi] += row.tokens;
  });
  const totals = buckets.map((_, bi) => values.reduce((sum, series) => sum + series[bi], 0));
  return { buckets, models, values, totals };
}

function niceMax(value: number): number {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalised = value / magnitude;
  const step = normalised <= 1 ? 1 : normalised <= 2 ? 2 : normalised <= 5 ? 5 : 10;
  return step * magnitude;
}

function formatTick(ms: number, bucketSeconds: number, locale?: string): string {
  const d = new Date(ms);
  if (bucketSeconds >= 86400) return d.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
  if (bucketSeconds >= 3600) return d.toLocaleString(locale, { weekday: 'short', hour: 'numeric' });
  return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
}

export function TokensByModelChart({ rows, bucketSeconds, fromMs, toMs, locale }: TokensByModelChartProps) {
  const { t } = useTranslation();
  const dark = useIsDark();
  const svgRef = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);

  const stack = useMemo(() => buildStack(rows, bucketSeconds, fromMs, toMs), [rows, bucketSeconds, fromMs, toMs]);
  const yMax = useMemo(() => niceMax(Math.max(1, ...stack.totals) * 1.05), [stack.totals]);

  const plotW = WIDTH - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const n = stack.buckets.length;
  const x = useCallback((i: number) => PAD.left + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW), [n, plotW]);
  const y = useCallback((v: number) => PAD.top + plotH - (v / yMax) * plotH, [plotH, yMax]);

  const areas = useMemo(() => {
    const cumulative = stack.buckets.map(() => 0);
    return stack.models.map((model, mi) => {
      const lower = [...cumulative];
      const upper = cumulative.map((base, bi) => base + stack.values[mi][bi]);
      upper.forEach((v, bi) => {
        cumulative[bi] = v;
      });
      const top = upper.map((v, bi) => `${bi === 0 ? 'M' : 'L'}${x(bi).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
      const bottom = lower
        .map((v, bi) => `L${x(bi).toFixed(1)},${y(v).toFixed(1)}`)
        .reverse()
        .join(' ');
      return { model, d: `${top} ${bottom} Z`, upper };
    });
  }, [stack, x, y]);

  const yTicks = useMemo(() => [0, yMax / 2, yMax], [yMax]);
  const xTicks = useMemo(() => {
    if (n === 0) return [];
    const count = Math.min(6, n);
    const out: number[] = [];
    for (let k = 0; k < count; k += 1) out.push(Math.round((k / Math.max(1, count - 1)) * (n - 1)));
    return [...new Set(out)];
  }, [n]);

  const onMove = useCallback(
    (event: React.MouseEvent<SVGSVGElement>) => {
      const svg = svgRef.current;
      if (!svg || n === 0) return;
      const rect = svg.getBoundingClientRect();
      const px = ((event.clientX - rect.left) / rect.width) * WIDTH;
      const ratio = (px - PAD.left) / plotW;
      setHover(Math.max(0, Math.min(n - 1, Math.round(ratio * (n - 1)))));
    },
    [n, plotW]
  );

  const labelFor = (model: string) =>
    model === OTHER_KEY ? t('insights.other') : model === UNKNOWN_KEY ? t('insights.unknown') : model;
  const empty = rows.length === 0;
  const tooltipLeft = hover === null ? 0 : Math.min(Math.max(x(hover) - 120, PAD.left), WIDTH - 260);

  return (
    <figure className={styles.chartFigure}>
      <figcaption className={styles.legend}>
        {stack.models.map((model, mi) => (
          <span key={model} className={styles.legendItem}>
            <i style={{ background: seriesColor(model === OTHER_KEY ? MAX_SERIES : mi, dark) }} />
            {labelFor(model)}
          </span>
        ))}
        {empty && <span className={styles.legendMuted}>{t('insights.series_empty')}</span>}
      </figcaption>
      <svg
        ref={svgRef}
        className={styles.chart}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={t('insights.series_title')}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        {yTicks.map((v) => (
          <g key={v}>
            <line x1={PAD.left} x2={WIDTH - PAD.right} y1={y(v)} y2={y(v)} className={styles.gridLine} />
            <text x={PAD.left - 8} y={y(v) + 4} className={styles.axisLabel} textAnchor="end">
              {formatCompact(v)}
            </text>
          </g>
        ))}
        {xTicks.map((i) => (
          <text key={i} x={x(i)} y={HEIGHT - 10} className={styles.axisLabel} textAnchor="middle">
            {formatTick(stack.buckets[i], bucketSeconds, locale)}
          </text>
        ))}
        {areas.map((area, mi) => (
          <path
            key={area.model}
            d={area.d}
            fill={seriesColor(area.model === OTHER_KEY ? MAX_SERIES : mi, dark)}
            fillOpacity={0.85}
            stroke="var(--bg-primary)"
            strokeWidth={1}
          />
        ))}
        {hover !== null && n > 0 && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + plotH} className={styles.hoverLine} />
            <foreignObject x={tooltipLeft} y={PAD.top} width={260} height={plotH}>
              <div className={styles.tooltip}>
                <div className={styles.tooltipTitle}>
                  {formatTick(stack.buckets[hover], bucketSeconds, locale)} · {formatCompact(stack.totals[hover])}
                </div>
                {stack.models.map((model, mi) =>
                  stack.values[mi][hover] > 0 ? (
                    <div key={model} className={styles.tooltipRow}>
                      <i style={{ background: seriesColor(model === OTHER_KEY ? MAX_SERIES : mi, dark) }} />
                      <span>{labelFor(model)}</span>
                      <b>{formatCompact(stack.values[mi][hover])}</b>
                    </div>
                  ) : null
                )}
              </div>
            </foreignObject>
          </g>
        )}
      </svg>
    </figure>
  );
}
