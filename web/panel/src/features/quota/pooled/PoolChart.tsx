/**
 * Pooled quota chart: recorded (solid) and projected (dashed) remaining
 * capacity with a "Now" divider, capacity cap line, refill annotations,
 * optional per-account overlay, and a hover tooltip. Hand-rolled SVG so the
 * single-file panel does not grow a charting dependency.
 */

import { useCallback, useMemo, useRef, useState } from 'react';
import type {
  AgenticAccountSeries,
  AgenticPoint,
  AgenticRefill,
} from '@/services/api/agenticQuota';
import { parseAgenticTime } from '@/services/api/agenticQuota';
import { formatInstant } from './format';
import type { ViewMode } from './usePooledQuota';
import styles from './PooledQuota.module.scss';

export interface PoolChartProps {
  recorded: AgenticPoint[];
  projected: AgenticPoint[];
  refills: AgenticRefill[];
  accounts?: AgenticAccountSeries[];
  capacity: number;
  nowMs: number;
  fromMs: number;
  toMs: number;
  color: string;
  mode: ViewMode;
  labelFor: (authId: string) => string;
  locale?: string;
}

interface XY {
  t: number;
  v: number;
}

const WIDTH = 1000;
const HEIGHT = 320;
const PAD = { top: 28, right: 16, bottom: 34, left: 52 };
const HOUR_MS = 60 * 60 * 1000;

function toPoints(points: AgenticPoint[] | undefined): XY[] {
  if (!points) return [];
  const out: XY[] = [];
  for (const p of points) {
    const t = parseAgenticTime(p.at);
    if (t === null) continue;
    out.push({ t, v: p.remaining });
  }
  return out;
}

/** Derivative views: drain = net %/h change (refills included), burn = consumption only. */
function derive(points: XY[], mode: ViewMode): XY[] {
  if (mode === 'remaining' || points.length < 2) return points;
  const out: XY[] = [];
  for (let i = 1; i < points.length; i += 1) {
    const dtHours = (points[i].t - points[i - 1].t) / HOUR_MS;
    if (dtHours <= 0) continue;
    const delta = points[i - 1].v - points[i].v;
    const rate = delta / dtHours;
    out.push({ t: points[i].t, v: mode === 'burn' ? Math.max(0, rate) : rate });
  }
  return out;
}

function formatTick(ms: number, locale?: string): string {
  return new Date(ms).toLocaleDateString(locale, { weekday: 'short', day: 'numeric' });
}

export function PoolChart(props: PoolChartProps) {
  const { recorded, projected, refills, accounts, capacity, nowMs, fromMs, toMs, color, mode, labelFor, locale } = props;
  const svgRef = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<{ x: number; y: number; t: number; v: number; projected: boolean } | null>(null);

  const recordedPts = useMemo(() => derive(toPoints(recorded), mode), [recorded, mode]);
  const projectedPts = useMemo(() => derive(toPoints(projected), mode), [projected, mode]);

  const yMax = useMemo(() => {
    if (mode === 'remaining') return Math.max(capacity, 1);
    let max = 1;
    for (const p of [...recordedPts, ...projectedPts]) max = Math.max(max, Math.abs(p.v));
    return Math.ceil(max * 1.15);
  }, [capacity, mode, recordedPts, projectedPts]);
  const yMin = mode === 'drain' ? -yMax : 0;

  const plotW = WIDTH - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const span = Math.max(1, toMs - fromMs);
  const x = useCallback((t: number) => PAD.left + ((t - fromMs) / span) * plotW, [fromMs, span, plotW]);
  const y = useCallback(
    (v: number) => PAD.top + plotH - ((v - yMin) / (yMax - yMin)) * plotH,
    [plotH, yMax, yMin]
  );

  const path = useCallback(
    (pts: XY[]) => pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(' '),
    [x, y]
  );
  const area = useCallback(
    (pts: XY[]) => {
      if (pts.length === 0) return '';
      const base = y(Math.max(0, yMin));
      return `${path(pts)} L${x(pts[pts.length - 1].t).toFixed(1)},${base.toFixed(1)} L${x(pts[0].t).toFixed(1)},${base.toFixed(1)} Z`;
    },
    [path, x, y, yMin]
  );

  const dayTicks = useMemo(() => {
    const ticks: number[] = [];
    const start = new Date(fromMs);
    start.setHours(0, 0, 0, 0);
    for (let t = start.getTime(); t <= toMs; t += 24 * HOUR_MS) {
      if (t >= fromMs) ticks.push(t);
    }
    return ticks;
  }, [fromMs, toMs]);

  const yTicks = useMemo(() => {
    const ticks = [yMin, (yMin + yMax) / 2, yMax];
    return ticks.map((v) => ({ v, label: `${Math.round(v)}%` }));
  }, [yMax, yMin]);

  const annotations = useMemo(() => {
    if (mode !== 'remaining') return [];
    const series = [...recordedPts, ...projectedPts];
    return refills
      .map((refill) => {
        const t = parseAgenticTime(refill.at);
        if (t === null || t < fromMs || t > toMs) return null;
        // Value right after the refill: first point at or after the refill time.
        const after = series.find((p) => p.t >= t) ?? series[series.length - 1];
        if (!after) return null;
        return { t, v: after.v, amount: refill.amount, projected: refill.projected, authId: refill.auth_id };
      })
      .filter((a): a is NonNullable<typeof a> => a !== null);
  }, [fromMs, mode, projectedPts, recordedPts, refills, toMs]);

  const overlay = useMemo(() => {
    if (!accounts || mode !== 'remaining') return [];
    return accounts.map((account) => ({
      id: account.auth_id,
      recorded: toPoints(account.recorded).map((p) => ({ t: p.t, v: p.v * account.weight })),
      projected: toPoints(account.projected).map((p) => ({ t: p.t, v: p.v * account.weight })),
    }));
  }, [accounts, mode]);

  const onMove = useCallback(
    (event: React.MouseEvent<SVGSVGElement>) => {
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      const px = ((event.clientX - rect.left) / rect.width) * WIDTH;
      const t = fromMs + ((px - PAD.left) / plotW) * span;
      const pick = (pts: XY[]) => {
        let best: XY | null = null;
        for (const p of pts) {
          if (!best || Math.abs(p.t - t) < Math.abs(best.t - t)) best = p;
        }
        return best;
      };
      const isProjected = t > nowMs;
      const point = pick(isProjected ? projectedPts : recordedPts) ?? pick(isProjected ? recordedPts : projectedPts);
      if (!point) {
        setHover(null);
        return;
      }
      setHover({ x: x(point.t), y: y(point.v), t: point.t, v: point.v, projected: point.t > nowMs });
    },
    [fromMs, nowMs, plotW, projectedPts, recordedPts, span, x, y]
  );

  const unit = mode === 'remaining' ? '% left' : '%/h';
  const gradientId = `pool-fill-${color.replace(/[^a-z0-9]/gi, '')}`;
  const nowX = x(Math.min(Math.max(nowMs, fromMs), toMs));
  const tooltipLeft = hover ? Math.min(hover.x, WIDTH - 260) : 0;

  return (
    <div className={styles.chartWrap}>
      <svg
        ref={svgRef}
        className={styles.chart}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.28" />
            <stop offset="100%" stopColor={color} stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {yTicks.map((tick) => (
          <g key={tick.v}>
            <line
              x1={PAD.left}
              x2={WIDTH - PAD.right}
              y1={y(tick.v)}
              y2={y(tick.v)}
              className={tick.v === yMax && mode === 'remaining' ? styles.capLine : styles.gridLine}
            />
            <text x={PAD.left - 8} y={y(tick.v) + 4} className={styles.axisLabel} textAnchor="end">
              {tick.label}
            </text>
          </g>
        ))}
        {dayTicks.map((t) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={PAD.top} y2={PAD.top + plotH} className={styles.gridLineV} />
            <text x={x(t)} y={HEIGHT - 12} className={styles.axisLabel} textAnchor="middle">
              {formatTick(t, locale)}
            </text>
          </g>
        ))}

        {overlay.map((series) => (
          <g key={series.id} className={styles.overlay}>
            <path d={path(series.recorded)} stroke={color} />
            <path d={path(series.projected)} stroke={color} strokeDasharray="4 4" />
          </g>
        ))}

        {mode === 'remaining' && <path d={area(recordedPts)} fill={`url(#${gradientId})`} />}
        <path d={path(recordedPts)} className={styles.recordedLine} stroke={color} />
        <path d={path(projectedPts)} className={styles.projectedLine} stroke={color} />

        <line x1={nowX} x2={nowX} y1={PAD.top - 6} y2={PAD.top + plotH} className={styles.nowLine} />
        <text x={nowX} y={PAD.top - 12} className={styles.nowLabel} textAnchor="middle">
          Now
        </text>
        {recordedPts.length > 0 && mode === 'remaining' && (
          <circle cx={nowX} cy={y(recordedPts[recordedPts.length - 1].v)} r={4.5} fill={color} />
        )}

        {annotations.map((a, index) => (
          <g key={`${a.t}-${index}`}>
            <line x1={x(a.t)} x2={x(a.t)} y1={y(a.v)} y2={y(a.v) - 14} stroke={color} strokeOpacity="0.5" />
            <text
              x={x(a.t)}
              y={y(a.v) - 18}
              className={a.projected ? styles.refillLabelProjected : styles.refillLabel}
              textAnchor="middle"
            >
              {`+${Math.round(a.amount)}%`}
              <title>{`${labelFor(a.authId)} · ${formatInstant(a.t, locale)}`}</title>
            </text>
          </g>
        ))}

        {hover && (
          <g>
            <line x1={hover.x} x2={hover.x} y1={PAD.top} y2={PAD.top + plotH} className={styles.hoverLine} />
            <circle cx={hover.x} cy={hover.y} r={5} fill={color} stroke="var(--bg-primary)" strokeWidth={2} />
            <foreignObject x={tooltipLeft} y={PAD.top - 24} width={260} height={32}>
              <div className={styles.tooltip}>
                {`${formatInstant(hover.t, locale)} · ${Math.round(hover.v)}${unit} · ${hover.projected ? 'projected' : 'recorded'}`}
              </div>
            </foreignObject>
          </g>
        )}
      </svg>
    </div>
  );
}
