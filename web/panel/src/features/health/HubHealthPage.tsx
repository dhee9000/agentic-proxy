/**
 * Hub Health page (agentic-proxy): is the hub itself healthy. ClickHouse sink
 * throughput, the quota poller, and credentials the router is holding back.
 * Read-mostly; the only mutations are "Replay spool" and "Clear cooldown".
 */

import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { IconEye, IconEyeOff, IconRefreshCw } from '@/components/ui/icons';
import { useHeaderRefresh } from '@/hooks/useHeaderRefresh';
import { useRevealGroup } from '@/hooks/motion';
import { useAuthStore } from '@/stores';
import { useShowEmails } from '@/features/quota/pooled/showEmails';
import headerStyles from '@/features/quota/components/QuotaHeader.module.scss';
import agenticStyles from '@/features/quota/components/QuotaHeaderAgentic.module.scss';
import { createSharedClock } from '@/utils/time/sharedClock';
import { ClickHouseCard } from './ClickHouseCard';
import { CooldownsCard } from './CooldownsCard';
import { QuotaPollerCard } from './QuotaPollerCard';
import { CLICKHOUSE_REFRESH_MS, useHubHealth } from './useHubHealth';
import styles from './HubHealth.module.scss';

// Cooldown countdowns tick coarsely; one shared timer for the page.
const countdownClock = createSharedClock({ intervalMs: 5_000 });

export function HubHealthPage() {
  const { t } = useTranslation();
  const connectionStatus = useAuthStore((state) => state.connectionStatus);
  const connected = connectionStatus === 'connected';
  const [showEmails, toggleShowEmails] = useShowEmails();
  const data = useHubHealth(connected);
  const revealRef = useRevealGroup<HTMLDivElement>();
  const nowMs = useSyncExternalStore(countdownClock.subscribe, countdownClock.getSnapshot, countdownClock.getSnapshot);

  // reloadAll is memoised in the hook, so the header slot does not churn.
  useHeaderRefresh(data.reloadAll, connected);

  const sinkState = data.clickhouse.data;
  const sinkHealthy = !!sinkState?.enabled && !!sinkState.sink?.healthy;
  const sinkLabel = !sinkState?.enabled
    ? t('health.ch_disabled')
    : sinkHealthy
      ? t('health.ch_connected')
      : t('health.ch_disconnected');
  const accountCount = data.poller.data?.accounts.length ?? 0;

  return (
    <div className={styles.page} ref={revealRef}>
      <header className={headerStyles.header}>
        <div className={headerStyles.copy}>
          <h1 className={headerStyles.title} data-reveal>
            {t('health.title')}
          </h1>
          <p className={headerStyles.meta} data-reveal>
            <span className={sinkHealthy ? headerStyles.metaLoaded : headerStyles.metaMuted}>
              {t('health.meta_sink', { state: sinkLabel })}
            </span>
            <span className={headerStyles.metaDot}>·</span>
            <span className={headerStyles.metaTotal}>{t('health.meta_accounts', { count: accountCount })}</span>
            <span className={headerStyles.metaDot}>·</span>
            <span className={headerStyles.metaMuted}>
              {t('health.meta_refresh', { seconds: CLICKHOUSE_REFRESH_MS / 1000 })}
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
            {t('health.refresh')}
          </button>
        </div>
      </header>

      <div className={styles.sections}>
        <ClickHouseCard
          state={data.clickhouse}
          archive={data.archive}
          replaying={data.replaying}
          disableControls={!connected}
          onReplay={() => void data.replaySpool()}
        />
        <div className={styles.pair}>
          <QuotaPollerCard state={data.poller} showEmails={showEmails} />
          <CooldownsCard
            state={data.credentials}
            showEmails={showEmails}
            nowMs={nowMs}
            clearingIndex={data.clearingIndex}
            disableControls={!connected}
            onClear={data.clearCooldown}
          />
        </div>
      </div>
    </div>
  );
}

export default HubHealthPage;
