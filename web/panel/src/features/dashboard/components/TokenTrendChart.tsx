/**
 * Stacked area of tokens by model over the selected period. Hand-rolled SVG
 * like the Quota pool chart so the single-file panel stays dependency-free.
 * Series colours follow the model in fixed slot order; "other" is neutral.
 */

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatCompactNumber } from '@/utils/format';
import type { UsageTrendPoint } from '@/services/api/dashboardUsage';
import { seriesClass } from './seriesColor';
import styles from './TokenTrendChart.module.scss';

export interface TokenTrendChartProps {
  points: UsageTrendPoint[];
  series: string[];
  bucket: 'hour' | 'day';
  locale?: string;
}

const DEFAULT_WIDTH = 960;
const HEIGHT = 260;
const PAD = { top: 12, right: 12, bottom: 28, left: 48 };
const TICKS = 4;

function tickLabel(ms: number, bucket: 'hour' | 'day', locale?: string): string {
  const date = new Date(ms);
  if (bucket === 'hour') {
    return date.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  }
  return date.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
}

function pointLabel(ms: number, bucket: 'hour' | 'day', locale?: string): string {
  const date = new Date(ms);
  if (bucket === 'hour') {
    return date.toLocaleString(locale, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  }
  return date.toLocaleDateString(locale, { weekday: 'short', month: 'short', day: 'numeric' });
}

export function TokenTrendChart({ points, series, bucket, locale }: TokenTrendChartProps) {
  const { t } = useTranslation();
  const svgRef = useRef<SVGSVGElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [WIDTH, setWidth] = useState(DEFAULT_WIDTH);

  // Measure the container so axis text keeps its size instead of stretching.
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const next = Math.round(entries[0]?.contentRect.width ?? 0);
      if (next > 0) setWidth(next);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const model = useMemo(() => {
    const count = points.length;
    const times = points.map((p) => Date.parse(p.at));
    const stacks = points.map((p) => {
      let acc = 0;
      return series.map((name) => {
        const value = Math.max(0, p.tokens?.[name] ?? 0);
        const y0 = acc;
        acc += value;
        return { y0, y1: acc, value };
      });
    });
    const peak = stacks.reduce((max, s) => Math.max(max, s[s.length - 1]?.y1 ?? 0), 0);
    const yMax = peak > 0 ? peak * 1.08 : 1;
    const plotW = WIDTH - PAD.left - PAD.right;
    const plotH = HEIGHT - PAD.top - PAD.bottom;
    const x = (i: number) => PAD.left + (count > 1 ? (i / (count - 1)) * plotW : plotW / 2);
    const y = (v: number) => PAD.top + plotH - (v / yMax) * plotH;
    const paths = series.map((_, si) => {
      if (count === 0) return '';
      const top = stacks.map((s, i) => `${x(i).toFixed(1)},${y(s[si].y1).toFixed(1)}`);
      const bottom = stacks.map((s, i) => `${x(i).toFixed(1)},${y(s[si].y0).toFixed(1)}`).reverse();
      return `M${top.join('L')}L${bottom.join('L')}Z`;
    });
    const lines = series.map((_, si) =>
      stacks.map((s, i) => `${x(i).toFixed(1)},${y(s[si].y1).toFixed(1)}`).join('L')
    );
    const ticks = Array.from({ length: TICKS + 1 }, (_, i) => (yMax * i) / TICKS);
    const every = count <= 8 ? 1 : Math.ceil(count / 8);
    const xTicks = times
      .map((ms, i) => ({ ms, i }))
      .filter(({ i }) => i % every === 0 || i === count - 1)
      .filter(({ i }, idx, arr) => idx === 0 || i - arr[idx - 1].i > every / 2);
    return { count, times, stacks, yMax, x, y, paths, lines, ticks, xTicks, plotH, peak };
  }, [points, series, WIDTH]);

  const onMove = useCallback(
    (event: React.MouseEvent<SVGSVGElement>) => {
      const svg = svgRef.current;
      if (!svg || model.count === 0) return;
      const rect = svg.getBoundingClientRect();
      const px = ((event.clientX - rect.left) / rect.width) * WIDTH;
      const plotW = WIDTH - PAD.left - PAD.right;
      const ratio = Math.min(1, Math.max(0, (px - PAD.left) / plotW));
      setHover(Math.round(ratio * (model.count - 1)));
    },
    [model.count, WIDTH]
  );

  if (model.count === 0 || model.peak === 0) {
    return <p className={styles.empty}>{t('dashboard_v2.empty_period')}</p>;
  }

  const active = hover === null ? null : points[hover];
  const activeStack = hover === null ? null : model.stacks[hover];
  const tooltipLeft = hover === null ? 0 : (model.x(hover) / WIDTH) * 100;

  return (
    <figure className={styles.chart}>
      <figcaption className={styles.legend}>
        {series.map((name, index) => (
          <span key={name} className={styles.legendItem}>
            <i className={`${styles.swatch} ${seriesClass(index, name)}`} aria-hidden="true" />
            {name === 'other' ? t('dashboard_v2.other_models') : name}
          </span>
        ))}
      </figcaption>
      <div className={styles.plotWrap} ref={wrapRef}>
        <svg
          ref={svgRef}
          className={styles.svg}
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          width={WIDTH}
          height={HEIGHT}
          role="img"
          aria-label={t('dashboard_v2.trend_aria')}
          onMouseMove={onMove}
          onMouseLeave={() => setHover(null)}
        >
          {model.ticks.map((value) => (
            <g key={value}>
              <line
                className={styles.grid}
                x1={PAD.left}
                x2={WIDTH - PAD.right}
                y1={model.y(value)}
                y2={model.y(value)}
              />
              <text className={styles.axisText} x={PAD.left - 8} y={model.y(value) + 4} textAnchor="end">
                {formatCompactNumber(Math.round(value))}
              </text>
            </g>
          ))}
          {model.paths.map((d, index) => (
            <path
              key={series[index]}
              d={d}
              className={`${styles.area} ${seriesClass(index, series[index])}`}
            />
          ))}
          {model.lines.map((d, index) => (
            <path
              key={`line-${series[index]}`}
              d={`M${d}`}
              className={`${styles.line} ${seriesClass(index, series[index])}`}
            />
          ))}
          {model.xTicks.map(({ ms, i }) => (
            <text
              key={ms}
              className={styles.axisText}
              x={model.x(i)}
              y={HEIGHT - 8}
              textAnchor={i === 0 ? 'start' : i === model.count - 1 ? 'end' : 'middle'}
            >
              {tickLabel(ms, bucket, locale)}
            </text>
          ))}
          {hover !== null && (
            <line
              className={styles.crosshair}
              x1={model.x(hover)}
              x2={model.x(hover)}
              y1={PAD.top}
              y2={HEIGHT - PAD.bottom}
            />
          )}
        </svg>
        {active && activeStack && (
          <div
            className={styles.tooltip}
            style={{
              left: `${tooltipLeft}%`,
              transform: tooltipLeft > 70 ? 'translateX(calc(-100% - 12px))' : 'translateX(12px)',
            }}
            role="status"
          >
            <span className={styles.tooltipTime}>{pointLabel(model.times[hover!], bucket, locale)}</span>
            {series.map((name, index) =>
              activeStack[index].value > 0 ? (
                <span key={name} className={styles.tooltipRow}>
                  <i className={`${styles.swatch} ${seriesClass(index, name)}`} aria-hidden="true" />
                  <span className={styles.tooltipName}>
                    {name === 'other' ? t('dashboard_v2.other_models') : name}
                  </span>
                  <b>{formatCompactNumber(activeStack[index].value)}</b>
                </span>
              ) : null
            )}
            <span className={styles.tooltipMeta}>
              {t('dashboard_v2.trend_tooltip_requests', {
                requests: active.requests.toLocaleString(),
                failed: active.failed.toLocaleString(),
              })}
            </span>
          </div>
        )}
      </div>
    </figure>
  );
}
