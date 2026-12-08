/**
 * Live page (agentic-proxy): request paths through the hub as they happen.
 * The flow graph is the memorable element; the rail is the quiet detail.
 */

import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconEye, IconEyeOff, IconPause, IconPlay } from '@/components/ui/icons';
import { useShowEmails } from '@/features/quota/pooled/showEmails';
import headerStyles from '@/features/quota/components/QuotaHeader.module.scss';
import agenticStyles from '@/features/quota/components/QuotaHeaderAgentic.module.scss';
import tableStyles from '@/features/requests/Requests.module.scss';
import { buildFlowGraph, inFlight, inWindow, ModelSlots, requestsPerMinute, WINDOW_OPTIONS, type WindowMinutes } from './flow';
import { FlowGraph } from './FlowGraph';
import { EventRail } from './EventRail';
import { useLiveEvents, type LiveStatus } from './useLiveEvents';
import styles from './Live.module.scss';

const STATUS_TONE: Record<LiveStatus, string> = {
  connecting: tableStyles.statusMuted,
  live: tableStyles.statusOk,
  reconnecting: tableStyles.statusWarn,
  unsupported: tableStyles.statusBad,
  paused: tableStyles.statusMuted,
  offline: tableStyles.statusMuted,
};

export default function LivePage() {
  const { t } = useTranslation();
  const [showEmails, toggleShowEmails] = useShowEmails();
  const [windowMinutes, setWindowMinutes] = useState<WindowMinutes>(5);
  const { status, events, pulses, paused, togglePause, nowMs } = useLiveEvents();
  // Slots live for the page so a model keeps its colour across window changes.
  const [slots] = useState(() => new ModelSlots());

  const windowed = useMemo(() => inWindow(events, nowMs, windowMinutes), [events, nowMs, windowMinutes]);
  const graph = useMemo(() => buildFlowGraph(windowed), [windowed]);
  const rpm = requestsPerMinute(events, nowMs);
  const flight = inFlight(events);

  return (
    <div className={tableStyles.page}>
      <header className={headerStyles.header}>
        <div className={headerStyles.copy}>
          <h1 className={headerStyles.title}>{t('live.title')}</h1>
          <p className={headerStyles.meta}>
            <span className={`${tableStyles.statusChip} ${STATUS_TONE[status]} ${status === 'live' ? styles.liveChip : ''}`}>
              {t(`live.status_${status}`)}
            </span>
            <span className={headerStyles.metaDot}>·</span>
            <span className={headerStyles.metaLoaded}>{t('live.rpm', { count: rpm })}</span>
            {flight.observed && (
              <>
                <span className={headerStyles.metaDot}>·</span>
                <span className={headerStyles.metaMuted}>{t('live.in_flight', { count: flight.count })}</span>
              </>
            )}
            <span className={headerStyles.metaDot}>·</span>
            <span className={headerStyles.metaMuted}>{t('live.window_events', { count: windowed.length })}</span>
          </p>
        </div>
        <div className={headerStyles.actions}>
          <div className={tableStyles.segment} role="group" aria-label={t('live.window_label')}>
            {WINDOW_OPTIONS.map((minutes) => (
              <button
                key={minutes}
                type="button"
                className={minutes === windowMinutes ? tableStyles.segmentActive : tableStyles.segmentButton}
                aria-pressed={minutes === windowMinutes}
                onClick={() => setWindowMinutes(minutes)}
              >
                {t('live.window_minutes', { count: minutes })}
              </button>
            ))}
          </div>
          <button type="button" className={agenticStyles.secondaryAction} aria-pressed={showEmails} onClick={toggleShowEmails}>
            {showEmails ? <IconEyeOff size={14} /> : <IconEye size={14} />}
            {t(showEmails ? 'quota_management.hide_emails' : 'quota_management.show_emails')}
          </button>
          <button
            type="button"
            className={headerStyles.primaryAction}
            aria-pressed={paused}
            onClick={togglePause}
            disabled={status === 'unsupported' || status === 'offline'}
          >
            {paused ? <IconPlay size={14} /> : <IconPause size={14} />}
            {t(paused ? 'live.resume' : 'live.pause')}
          </button>
        </div>
      </header>

      {status === 'unsupported' && (
        <section className={tableStyles.card}>
          <div className={tableStyles.stateNote}>
            <strong>{t('live.unsupported_title')}</strong>
            <span>{t('live.unsupported_hint')}</span>
          </div>
        </section>
      )}

      <div className={styles.body}>
        <section className={`${tableStyles.card} ${styles.graphCard}`} aria-label={t('live.graph_title')}>
          <div className={tableStyles.cardHeader}>
            <h2>{t('live.graph_title')}</h2>
            <span className={styles.cardMeta}>{t('live.graph_meta', { count: windowMinutes })}</span>
          </div>
          <FlowGraph graph={graph} pulses={pulses} slots={slots} showEmails={showEmails} nowMs={nowMs} />
        </section>
        <section className={`${tableStyles.card} ${styles.railCard}`} aria-label={t('live.rail_title')}>
          <div className={tableStyles.cardHeader}>
            <h2>{t('live.rail_title')}</h2>
          </div>
          <EventRail events={events} showEmails={showEmails} />
        </section>
      </div>
    </div>
  );
}
