/**
 * Observability page (agentic-proxy): ClickHouse sink status, per-session
 * routing/cache audit, and the live routing plan. Read-mostly ops view; the
 * only mutations are "Replay spool" and refresh.
 */

import { useTranslation } from 'react-i18next';
import { IconEye, IconEyeOff, IconRefreshCw } from '@/components/ui/icons';
import { useHeaderRefresh } from '@/hooks/useHeaderRefresh';
import { useRevealGroup } from '@/hooks/motion';
import { useAuthStore } from '@/stores';
import { useShowEmails } from '@/features/quota/pooled/showEmails';
import headerStyles from '@/features/quota/components/QuotaHeader.module.scss';
import agenticStyles from '@/features/quota/components/QuotaHeaderAgentic.module.scss';
import { ClickHouseCard } from './ClickHouseCard';
import { SessionsSection } from './SessionsSection';
import { RoutingPlanSection } from './RoutingPlanSection';
import { CLICKHOUSE_REFRESH_MS, useObservability } from './useObservability';
import styles from './Observability.module.scss';

export function ObservabilityPage() {
  const { t } = useTranslation();
  const connectionStatus = useAuthStore((state) => state.connectionStatus);
  const connected = connectionStatus === 'connected';
  const [showEmails, toggleShowEmails] = useShowEmails();
  const data = useObservability(connected);
  const revealRef = useRevealGroup<HTMLDivElement>();

  // reloadAll is memoised in the hook, so the header slot does not churn.
  useHeaderRefresh(data.reloadAll, connected);

  const sessionCount = data.sessions.data?.summary.sessions ?? 0;
  const sinkState = data.clickhouse.data;
  const sinkLabel = !sinkState?.enabled
    ? t('observability.ch_disabled')
    : sinkState.sink?.healthy
      ? t('observability.ch_connected')
      : t('observability.ch_disconnected');

  return (
    <div className={styles.page} ref={revealRef}>
      <header className={headerStyles.header}>
        <div className={headerStyles.copy}>
          <h1 className={headerStyles.title} data-reveal>
            {t('observability.title')}
          </h1>
          <p className={headerStyles.meta} data-reveal>
            <span className={sinkState?.enabled && sinkState.sink?.healthy ? headerStyles.metaLoaded : headerStyles.metaMuted}>
              {t('observability.meta_sink', { state: sinkLabel })}
            </span>
            <span className={headerStyles.metaDot}>·</span>
            <span className={headerStyles.metaTotal}>
              {t('observability.meta_sessions', { count: sessionCount })}
            </span>
            <span className={headerStyles.metaDot}>·</span>
            <span className={headerStyles.metaMuted}>
              {t('observability.meta_refresh', { seconds: CLICKHOUSE_REFRESH_MS / 1000 })}
            </span>
          </p>
        </div>
        <div className={headerStyles.actions} data-reveal>
          <button
            type="button"
            className={agenticStyles.secondaryAction}
            aria-pressed={showEmails}
            onClick={toggleShowEmails}
          >
            {showEmails ? <IconEyeOff size={14} /> : <IconEye size={14} />}
            {t(showEmails ? 'quota_management.hide_emails' : 'quota_management.show_emails')}
          </button>
          <button
            type="button"
            className={headerStyles.primaryAction}
            onClick={() => void data.reloadAll()}
            disabled={!connected || data.refreshing}
          >
            <IconRefreshCw size={14} className={data.refreshing ? headerStyles.spinning : undefined} />
            {t('observability.refresh')}
          </button>
        </div>
      </header>

      <div className={styles.sections}>
        <ClickHouseCard
          state={data.clickhouse}
          replaying={data.replaying}
          disableControls={!connected}
          onReplay={() => void data.replaySpool()}
        />
        <RoutingPlanSection state={data.routing} showEmails={showEmails} />
        <SessionsSection state={data.sessions} showEmails={showEmails} />
      </div>
    </div>
  );
}

export default ObservabilityPage;
