/**
 * Three-column flow graph (client → model → account). Edges are curved, their
 * weight follows volume in the selected window, and each finished request
 * sends a pulse along its path (SMIL animateMotion). Under
 * prefers-reduced-motion the pulses are skipped and recently active edges are
 * drawn brighter instead.
 */

import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { seriesColor } from '@/features/insights/palette';
import { useIsDark } from '@/features/insights/useIsDark';
import { maskIdentity } from '@/features/quota/pooled/mask';
import {
  accountNodeID,
  clientNodeID,
  modelNodeID,
  type FlowEdge,
  type FlowGraph as Graph,
  type FlowNode,
  type ModelSlots,
} from './flow';
import type { Pulse } from './useLiveEvents';
import styles from './Live.module.scss';

const WIDTH = 960;
const NODE_W = 212;
const NODE_H = 36;
const ROW = 48;
const TOP = 36;
const COL_X = [16, (WIDTH - NODE_W) / 2, WIDTH - NODE_W - 16] as const;
const MAX_LABEL = 24;
const RECENT_MS = 5000;
const PULSE_SEGMENT_S = 0.9;

export interface FlowGraphProps {
  graph: Graph;
  pulses: Pulse[];
  slots: ModelSlots;
  showEmails: boolean;
  nowMs: number;
}

interface Placed {
  node: FlowNode;
  x: number;
  y: number;
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );
  useEffect(() => {
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!media) return;
    const update = () => setReduced(media.matches);
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, []);
  return reduced;
}

function truncate(label: string): string {
  return label.length > MAX_LABEL ? `${label.slice(0, MAX_LABEL - 1)}…` : label;
}

function edgePath(from: Placed, to: Placed): string {
  const x1 = from.x + NODE_W;
  const y1 = from.y + NODE_H / 2;
  const x2 = to.x;
  const y2 = to.y + NODE_H / 2;
  const mid = (x1 + x2) / 2;
  return `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`;
}

export function FlowGraph({ graph, pulses, slots, showEmails, nowMs }: FlowGraphProps) {
  const { t } = useTranslation();
  const dark = useIsDark();
  const reducedMotion = usePrefersReducedMotion();

  const placed = useMemo(() => {
    const map = new Map<string, Placed>();
    const columns = [graph.clients, graph.models, graph.accounts];
    const rows = Math.max(1, ...columns.map((column) => column.length));
    columns.forEach((column, index) => {
      // Shorter columns are centred against the tallest one.
      const offset = ((rows - column.length) * ROW) / 2;
      column.forEach((node, row) => {
        map.set(node.id, { node, x: COL_X[index], y: TOP + offset + row * ROW });
      });
    });
    return { map, height: TOP + rows * ROW + 8 };
  }, [graph]);

  const colorFor = (model: string) => seriesColor(slots.slot(model), dark);
  const failureColor = dark ? '#cf4b3a' : '#c65746';

  const edgeWidth = (edge: FlowEdge) =>
    graph.maxEdgeRequests > 0 ? 1.5 + 6.5 * (edge.requests / graph.maxEdgeRequests) : 1.5;
  const edgeOpacity = (edge: FlowEdge) => {
    const base = graph.maxEdgeRequests > 0 ? 0.3 + 0.45 * (edge.requests / graph.maxEdgeRequests) : 0.3;
    if (reducedMotion && nowMs - edge.lastMs <= RECENT_MS) return 1;
    return base;
  };

  const labelFor = (node: FlowNode) => {
    if (node.column === 'account') {
      const identity = node.identity || node.label;
      return truncate(showEmails ? identity : maskIdentity(identity));
    }
    return truncate(node.label);
  };

  const empty = graph.clients.length === 0;

  return (
    <svg
      className={styles.graph}
      viewBox={`0 0 ${WIDTH} ${placed.height}`}
      role="img"
      aria-label={t('live.graph_label')}
      preserveAspectRatio="xMidYMin meet"
    >
      {[t('live.col_clients'), t('live.col_models'), t('live.col_accounts')].map((title, index) => (
        <text key={title} x={COL_X[index]} y={18} className={styles.columnTitle}>
          {title}
        </text>
      ))}

      {empty && (
        <text x={WIDTH / 2} y={TOP + ROW} textAnchor="middle" className={styles.graphEmpty}>
          {t('live.graph_empty')}
        </text>
      )}

      <g fill="none" strokeLinecap="round">
        {graph.edges.map((edge) => {
          const from = placed.map.get(edge.from);
          const to = placed.map.get(edge.to);
          if (!from || !to) return null;
          return (
            <path
              key={edge.id}
              d={edgePath(from, to)}
              stroke={colorFor(edge.model)}
              strokeWidth={edgeWidth(edge)}
              strokeOpacity={edgeOpacity(edge)}
              className={styles.edge}
            >
              <title>{`${edge.requests} · ${edge.model}`}</title>
            </path>
          );
        })}
      </g>

      {[...placed.map.values()].map(({ node, x, y }) => {
        const label = labelFor(node);
        const badge = String(node.requests);
        const badgeW = 10 + badge.length * 7;
        return (
          <g key={node.id} className={styles.node} transform={`translate(${x} ${y})`}>
            <rect width={NODE_W} height={NODE_H} rx={6} className={styles.nodeBox} />
            {node.column === 'model' && <rect x={0} y={8} width={3} height={NODE_H - 16} rx={1.5} fill={colorFor(node.label)} />}
            <text x={node.column === 'model' ? 12 : 10} y={NODE_H / 2} dominantBaseline="central" className={styles.nodeLabel}>
              {label}
              <title>{node.provider ? `${node.identity ?? node.label} · ${node.provider}` : node.label}</title>
            </text>
            <g transform={`translate(${NODE_W - badgeW - 8} ${(NODE_H - 20) / 2})`}>
              <rect width={badgeW} height={20} rx={5} className={node.failed > 0 ? styles.badgeFailed : styles.badge} />
              <text x={badgeW / 2} y={10} textAnchor="middle" dominantBaseline="central" className={styles.badgeText}>
                {badge}
              </text>
            </g>
          </g>
        );
      })}

      {!reducedMotion &&
        pulses.map((pulse) => {
          const c = placed.map.get(clientNodeID(pulse.event.client));
          const m = placed.map.get(modelNodeID(pulse.event.model));
          const a = placed.map.get(accountNodeID(pulse.event));
          if (!c || !m || !a) return null;
          const color = pulse.event.failed ? failureColor : colorFor(pulse.event.model);
          return (
            <circle key={pulse.id} r={4.5} fill={color} className={styles.pulse}>
              <animateMotion dur={`${PULSE_SEGMENT_S}s`} begin="0s" fill="freeze" path={edgePath(c, m)} />
              <animateMotion dur={`${PULSE_SEGMENT_S}s`} begin={`${PULSE_SEGMENT_S}s`} fill="freeze" path={edgePath(m, a)} />
              <animate attributeName="opacity" from="1" to="0" begin={`${PULSE_SEGMENT_S * 2}s`} dur="0.3s" fill="freeze" />
            </circle>
          );
        })}
    </svg>
  );
}
