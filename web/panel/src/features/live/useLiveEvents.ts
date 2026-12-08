/**
 * Subscribes to the hub's request event stream with reconnect/backoff, pauses
 * while the tab is hidden or the user asks, and keeps a bounded in-memory
 * window of events plus the short-lived pulses the flow graph animates.
 */

import { useCallback, useEffect, useState } from 'react';
import { useAuthStore } from '@/stores';
import {
  LiveStreamUnsupportedError,
  readLiveStream,
  type LiveEvent,
} from '@/services/api/agenticEvents';
import { appendEvents, eventKey, eventTimeMs, type StoredEvent } from './flow';

export type LiveStatus = 'connecting' | 'live' | 'reconnecting' | 'unsupported' | 'paused' | 'offline';

export interface Pulse {
  id: string;
  event: LiveEvent;
  /** Arrival instant; the graph removes the pulse after its animation. */
  startedMs: number;
}

export interface LiveEventsState {
  status: LiveStatus;
  events: StoredEvent[];
  pulses: Pulse[];
  paused: boolean;
  togglePause: () => void;
  /** Ticks every second so edge weights and the window age without new events. */
  nowMs: number;
}

const BACKOFF_MIN_MS = 1000;
const BACKOFF_MAX_MS = 30_000;
/** Events older than this on arrival (replay, catch-up) do not pulse. */
const PULSE_FRESHNESS_MS = 5000;
export const PULSE_LIFETIME_MS = 2200;
const MAX_PULSES = 40;

export function useLiveEvents(): LiveEventsState {
  const connectionStatus = useAuthStore((state) => state.connectionStatus);
  const apiBase = useAuthStore((state) => state.apiBase);
  const managementKey = useAuthStore((state) => state.managementKey);
  const connected = connectionStatus === 'connected' && Boolean(apiBase) && Boolean(managementKey);

  const [status, setStatus] = useState<LiveStatus>('connecting');
  const [events, setEvents] = useState<StoredEvent[]>([]);
  const [pulses, setPulses] = useState<Pulse[]>([]);
  const [paused, setPaused] = useState(false);
  const [hidden, setHidden] = useState(() => typeof document !== 'undefined' && document.hidden);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [unsupported, setUnsupported] = useState(false);

  useEffect(() => {
    const onVisibility = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Expire pulses once their animation has finished.
  useEffect(() => {
    if (pulses.length === 0) return;
    const oldest = pulses[0].startedMs;
    const wait = Math.max(50, oldest + PULSE_LIFETIME_MS - Date.now());
    const timer = window.setTimeout(() => {
      const cutoff = Date.now() - PULSE_LIFETIME_MS;
      setPulses((prev) => prev.filter((pulse) => pulse.startedMs >= cutoff));
    }, wait);
    return () => window.clearTimeout(timer);
  }, [pulses]);

  const togglePause = useCallback(() => setPaused((prev) => !prev), []);

  const active = connected && !paused && !hidden && !unsupported;

  useEffect(() => {
    if (!connected) {
      setStatus('offline');
      return;
    }
    if (unsupported) {
      setStatus('unsupported');
      return;
    }
    if (!active) {
      setStatus('paused');
      return;
    }
    const controller = new AbortController();
    let cancelled = false;
    let attempt = 0;
    let retryTimer = 0;
    let batch: StoredEvent[] = [];
    let flushTimer = 0;

    const flush = () => {
      flushTimer = 0;
      if (batch.length === 0) return;
      const pending = batch;
      batch = [];
      const now = Date.now();
      setEvents((prev) => appendEvents(prev, pending, now));
      const fresh = pending.filter(
        (entry) => entry.event.type === 'request_end' && now - entry.atMs <= PULSE_FRESHNESS_MS
      );
      if (fresh.length > 0) {
        setPulses((prev) =>
          [...prev, ...fresh.map((entry) => ({ id: eventKey(entry.event), event: entry.event, startedMs: now }))].slice(
            -MAX_PULSES
          )
        );
      }
    };

    const onEvent = (event: LiveEvent) => {
      const seenMs = Date.now();
      batch.push({ event, atMs: eventTimeMs(event, seenMs), seenMs });
      // Coalesce the replay burst into one render.
      if (!flushTimer) flushTimer = window.setTimeout(flush, 32);
    };

    const run = async () => {
      while (!cancelled) {
        setStatus(attempt === 0 ? 'connecting' : 'reconnecting');
        try {
          await readLiveStream({
            apiBase,
            managementKey,
            signal: controller.signal,
            onOpen: () => {
              attempt = 0;
              setStatus('live');
            },
            onEvent,
          });
        } catch (error) {
          if (cancelled) return;
          if (error instanceof LiveStreamUnsupportedError) {
            setUnsupported(true);
            setStatus('unsupported');
            return;
          }
        }
        if (cancelled) return;
        attempt += 1;
        const delay = Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** Math.min(attempt - 1, 5));
        setStatus('reconnecting');
        await new Promise<void>((resolve) => {
          retryTimer = window.setTimeout(resolve, delay);
        });
      }
    };
    void run();

    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(retryTimer);
      window.clearTimeout(flushTimer);
    };
  }, [active, connected, unsupported, apiBase, managementKey]);

  return { status, events, pulses, paused, togglePause, nowMs };
}
