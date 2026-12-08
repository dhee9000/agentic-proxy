/**
 * The Costs page's memorable element: USD per bucket as a stacked area by the
 * selected group, with a thin cumulative-spend strip underneath that shares
 * the x axis (two plots, one axis each, rather than a dual-axis chart). Same
 * hand-rolled SVG approach and palette as the Insights chart; the top six
 * keys by spend get the fixed hues, the rest fold into "Other".
 */

import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgenticCostSeriesRow, CostGroup } from '@/services/api/agenticRequests';
import { formatUsd } from '@/features/requests/format';
import { MAX_SERIES, OTHER_KEY, seriesColor } from '@/features/insights/palette';
import { useIsDark } from '@/features/insights/useIsDark';
import { maskIdentity } from '@/features/quota/pooled/mask';
import { buildCostStack, niceMax, UNKNOWN_KEY } from './stack';
import insightStyles from '@/features/insights/Insights.module.scss';
import styles from './Costs.module.scss';

interface BurnChartProps {
  rows: AgenticCostSeriesRow[];
  bucketSeconds: number;
  fromMs: number;
  toMs: number;
  group: CostGroup;
  showEmails: boolean;
  keyName: (hash: string) => string;
  locale?: string;
}

const WIDTH = 1000;
const MAIN_H = 240;
const GAP = 28;
const STRIP_H = 64;
const PAD = { top: 16, right: 16, bottom: 28, left: 64 };
const HEIGHT = PAD.top + MAIN_H + GAP + STRIP_H + PAD.bottom;

function formatTick(ms: number, bucketSeconds: number, locale?: string): string {
  const d = new Date(ms);
  if (bucketSeconds >= 86400) return d.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
  if (bucketSeconds >= 3600) return d.toLocaleString(locale, { weekday: 'short', hour: 'numeric' });
  return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
}

export function BurnChart({ rows, bucketSeconds, fromMs, toMs, group, showEmails, keyName, locale }: BurnChartProps) {
  const { t } = useTranslation();
  const dark = useIsDark();
  const svgRef = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);

  const stack = useMemo(() => buildCostStack(rows, bucketSeconds, fromMs, toMs), [rows, bucketSeconds, fromMs, toMs]);
  const yMax = useMemo(() => niceMax(Math.max(0, ...stack.totals) * 1.05), [stack.totals]);
  const cumMax = useMemo(() => niceMax((stack.cumulative[stack.cumulative.length - 1] ?? 0) * 1.05), [stack.cumulative]);

  const plotW = WIDTH - PAD.left - PAD.right;
  const n = stack.buckets.length;
  const x = useCallback((i: number) => PAD.left + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW), [n, plotW]);
  const y = useCallback((v: number) => PAD.top + MAIN_H - (v / yMax) * MAIN_H, [yMax]);
  const stripTop = PAD.top + MAIN_H + GAP;
  const yStrip = useCallback((v: number) => stripTop + STRIP_H - (v / cumMax) * STRIP_H, [cumMax, stripTop]);

  const areas = useMemo(() => {
    const cumulative = stack.buckets.map(() => 0);
    return stack.keys.map((key, ki) => {
      const lower = [...cumulative];
      const upper = cumulative.map((base, bi) => base + stack.values[ki][bi]);
      upper.forEach((v, bi) => {
        cumulative[bi] = v;
      });
      const top = upper.map((v, bi) => `${bi === 0 ? 'M' : 'L'}${x(bi).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
      const bottom = lower
        .map((v, bi) => `L${x(bi).toFixed(1)},${y(v).toFixed(1)}`)
        .reverse()
        .join(' ');
      return { key, d: `${top} ${bottom} Z` };
    });
  }, [stack, x, y]);

  const cumulativePath = useMemo(
    () => stack.cumulative.map((v, bi) => `${bi === 0 ? 'M' : 'L'}${x(bi).toFixed(1)},${yStrip(v).toFixed(1)}`).join(' '),
    [stack.cumulative, x, yStrip]
  );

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

  const labelFor = (key: string) => {
    if (key === OTHER_KEY) return t('costs.other');
    if (key === UNKNOWN_KEY) return t('costs.unknown');
    if (group === 'key') return keyName(key);
    if (group === 'auth') return showEmails ? key : maskIdentity(key);
    return key;
  };
  const colorFor = (key: string, ki: number) => seriesColor(key === OTHER_KEY ? MAX_SERIES : ki, dark);
  const empty = rows.length === 0 || stack.totals.every((v) => v === 0);
  const tooltipLeft = hover === null ? 0 : Math.min(Math.max(x(hover) - 120, PAD.left), WIDTH - 260);
  const cumulativeColor = dark ? '#d5d9df' : '#2c3138';

  return (
    <figure className={insightStyles.chartFigure}>
      <figcaption className={insightStyles.legend}>
        {stack.keys.map((key, ki) => (
          <span key={key} className={insightStyles.legendItem}>
            <i style={{ background: colorFor(key, ki) }} />
            {labelFor(key)}
          </span>
        ))}
        <span className={insightStyles.legendItem}>
          <i className={styles.legendLine} style={{ background: cumulativeColor }} />
          {t('costs.cumulative')}
        </span>
        {empty && <span className={insightStyles.legendMuted}>{t('costs.chart_empty')}</span>}
      </figcaption>
      <svg
        ref={svgRef}
        className={styles.chart}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={t('costs.chart_title', { group: t(`costs.group_${group}`) })}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        {[0, yMax / 2, yMax].map((v) => (
          <g key={`y${v}`}>
            <line x1={PAD.left} x2={WIDTH - PAD.right} y1={y(v)} y2={y(v)} className={insightStyles.gridLine} />
            <text x={PAD.left - 8} y={y(v) + 4} className={insightStyles.axisLabel} textAnchor="end">
              {formatUsd(v)}
            </text>
          </g>
        ))}
        {[0, cumMax].map((v) => (
          <g key={`c${v}`}>
            <line x1={PAD.left} x2={WIDTH - PAD.right} y1={yStrip(v)} y2={yStrip(v)} className={insightStyles.gridLine} />
            <text x={PAD.left - 8} y={yStrip(v) + 4} className={insightStyles.axisLabel} textAnchor="end">
              {formatUsd(v)}
            </text>
          </g>
        ))}
        <text x={PAD.left} y={stripTop - 8} className={insightStyles.axisLabel}>
          {t('costs.cumulative')}
        </text>
        {xTicks.map((i) => (
          <text key={i} x={x(i)} y={HEIGHT - 8} className={insightStyles.axisLabel} textAnchor="middle">
            {formatTick(stack.buckets[i], bucketSeconds, locale)}
          </text>
        ))}
        {areas.map((area, ki) => (
          <path key={area.key} d={area.d} fill={colorFor(area.key, ki)} fillOpacity={0.85} stroke="var(--bg-primary)" strokeWidth={1} />
        ))}
        {n > 0 && (
          <path d={cumulativePath} fill="none" stroke={cumulativeColor} strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        )}
        {hover !== null && n > 0 && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={stripTop + STRIP_H} className={insightStyles.hoverLine} />
            <circle cx={x(hover)} cy={yStrip(stack.cumulative[hover])} r={4} fill={cumulativeColor} stroke="var(--bg-primary)" strokeWidth={2} />
            <foreignObject x={tooltipLeft} y={PAD.top} width={260} height={MAIN_H + GAP + STRIP_H}>
              <div className={insightStyles.tooltip}>
                <div className={insightStyles.tooltipTitle}>
                  {formatTick(stack.buckets[hover], bucketSeconds, locale)} · {formatUsd(stack.totals[hover])}
                </div>
                {stack.keys.map((key, ki) =>
                  stack.values[ki][hover] > 0 ? (
                    <div key={key} className={insightStyles.tooltipRow}>
                      <i style={{ background: colorFor(key, ki) }} />
                      <span>{labelFor(key)}</span>
                      <b>{formatUsd(stack.values[ki][hover])}</b>
                    </div>
                  ) : null
                )}
                <div className={`${insightStyles.tooltipRow} ${styles.tooltipCumulative}`}>
                  <i style={{ background: cumulativeColor }} />
                  <span>{t('costs.cumulative')}</span>
                  <b>{formatUsd(stack.cumulative[hover])}</b>
                </div>
              </div>
            </foreignObject>
          </g>
        )}
      </svg>
    </figure>
  );
}
