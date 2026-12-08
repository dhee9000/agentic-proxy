/**
 * Pure helpers for the Live page: the event window, the flow graph derived
 * from it, and per-model colour slots. Kept free of React so tests can drive
 * them directly.
 */

import type { LiveEvent } from '@/services/api/agenticEvents';
import { MAX_SERIES } from '@/features/insights/palette';

export type WindowMinutes = 1 | 5 | 10;
export const WINDOW_OPTIONS: WindowMinutes[] = [1, 5, 10];
/** Oldest event kept in memory, regardless of the selected window. */
export const RETENTION_MS = 10 * 60_000;
/** Hard cap so a burst cannot grow the window without bound. */
export const MAX_EVENTS = 4000;

export interface StoredEvent {
  event: LiveEvent;
  /** Event instant in ms; falls back to arrival time when ts is unparsable. */
  atMs: number;
  /** Arrival instant in ms. */
  seenMs: number;
}

export function eventTimeMs(event: LiveEvent, fallbackMs: number): number {
  const parsed = Date.parse(event.ts);
  return Number.isFinite(parsed) ? parsed : fallbackMs;
}

export function eventKey(event: LiveEvent): string {
  return `${event.type}|${event.request_id}`;
}

/** Appends new events, drops duplicates and anything past retention or the cap. */
export function appendEvents(current: StoredEvent[], incoming: StoredEvent[], nowMs: number): StoredEvent[] {
  const seen = new Set(current.map((entry) => eventKey(entry.event)));
  const merged = current.slice();
  for (const entry of incoming) {
    const key = eventKey(entry.event);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(entry);
  }
  const cutoff = nowMs - RETENTION_MS;
  const kept = merged.filter((entry) => entry.atMs >= cutoff);
  return kept.length > MAX_EVENTS ? kept.slice(kept.length - MAX_EVENTS) : kept;
}

export function inWindow(events: StoredEvent[], nowMs: number, minutes: WindowMinutes): StoredEvent[] {
  const cutoff = nowMs - minutes * 60_000;
  return events.filter((entry) => entry.atMs >= cutoff);
}

/** Requests finished in the last 60 s. */
export function requestsPerMinute(events: StoredEvent[], nowMs: number): number {
  const cutoff = nowMs - 60_000;
  let count = 0;
  for (const entry of events) {
    if (entry.event.type === 'request_end' && entry.atMs >= cutoff) count += 1;
  }
  return count;
}

/** Starts without a matching end. Zero when the hub emits end events only. */
export function inFlight(events: StoredEvent[]): { count: number; observed: boolean } {
  const open = new Set<string>();
  let observed = false;
  for (const entry of events) {
    if (entry.event.type === 'request_start') {
      observed = true;
      open.add(entry.event.request_id);
    } else {
      open.delete(entry.event.request_id);
    }
  }
  return { count: open.size, observed };
}

export type Column = 'client' | 'model' | 'account';

export interface FlowNode {
  id: string;
  column: Column;
  /** Display label; account labels are resolved by the caller (masking). */
  label: string;
  /** Finished requests in the window. */
  requests: number;
  failed: number;
  /** Provider for account nodes, used as a secondary label. */
  provider?: string;
  /** Email or id for account nodes, before masking. */
  identity?: string;
  /** Last activity in ms, for static intensity under reduced motion. */
  lastMs: number;
}

export interface FlowEdge {
  id: string;
  from: string;
  to: string;
  /** Model whose colour the edge wears. */
  model: string;
  requests: number;
  failed: number;
  lastMs: number;
}

export interface FlowGraph {
  clients: FlowNode[];
  models: FlowNode[];
  accounts: FlowNode[];
  edges: FlowEdge[];
  maxEdgeRequests: number;
}

export const clientNodeID = (client: string) => `c:${client}`;
export const modelNodeID = (model: string) => `m:${model}`;
export const accountNodeID = (event: Pick<LiveEvent, 'auth_id' | 'auth_email' | 'provider'>) =>
  `a:${event.auth_id || event.auth_email || `${event.provider}:unknown`}`;

/** Builds the three-column graph from the window. Nodes are sorted by volume. */
export function buildFlowGraph(events: StoredEvent[]): FlowGraph {
  const nodes = new Map<string, FlowNode>();
  const edges = new Map<string, FlowEdge>();
  const touchNode = (id: string, column: Column, label: string, entry: StoredEvent, extra?: Partial<FlowNode>) => {
    let node = nodes.get(id);
    if (!node) {
      node = { id, column, label, requests: 0, failed: 0, lastMs: 0, ...extra };
      nodes.set(id, node);
    }
    node.requests += 1;
    if (entry.event.failed) node.failed += 1;
    if (entry.atMs > node.lastMs) node.lastMs = entry.atMs;
    if (extra?.identity && !node.identity) node.identity = extra.identity;
  };
  const touchEdge = (from: string, to: string, entry: StoredEvent) => {
    const id = `${from}>${to}`;
    let edge = edges.get(id);
    if (!edge) {
      edge = { id, from, to, model: entry.event.model, requests: 0, failed: 0, lastMs: 0 };
      edges.set(id, edge);
    }
    edge.requests += 1;
    if (entry.event.failed) edge.failed += 1;
    if (entry.atMs > edge.lastMs) edge.lastMs = entry.atMs;
  };
  for (const entry of events) {
    if (entry.event.type !== 'request_end') continue;
    const { event } = entry;
    const c = clientNodeID(event.client);
    const m = modelNodeID(event.model);
    const a = accountNodeID(event);
    touchNode(c, 'client', event.client, entry);
    touchNode(m, 'model', event.model, entry);
    touchNode(a, 'account', event.auth_email || event.auth_id || '—', entry, {
      provider: event.provider,
      identity: event.auth_email || event.auth_id,
    });
    touchEdge(c, m, entry);
    touchEdge(m, a, entry);
  }
  const byVolume = (x: FlowNode, y: FlowNode) => y.requests - x.requests || x.label.localeCompare(y.label);
  const all = [...nodes.values()];
  const edgeList = [...edges.values()];
  return {
    clients: all.filter((node) => node.column === 'client').sort(byVolume),
    models: all.filter((node) => node.column === 'model').sort(byVolume),
    accounts: all.filter((node) => node.column === 'account').sort(byVolume),
    edges: edgeList,
    maxEdgeRequests: edgeList.reduce((max, edge) => Math.max(max, edge.requests), 0),
  };
}

/**
 * Stable colour slots: a model keeps the slot it was first given for the life
 * of the page (colour follows the entity, never its rank). Past MAX_SERIES
 * models share the neutral "other" slot.
 */
export class ModelSlots {
  private readonly slots = new Map<string, number>();

  slot(model: string): number {
    const existing = this.slots.get(model);
    if (existing !== undefined) return existing;
    const next = this.slots.size;
    this.slots.set(model, next);
    return next;
  }

  /** True when the model's slot falls into the neutral tail. */
  isOther(model: string): boolean {
    return this.slot(model) >= MAX_SERIES;
  }
}
