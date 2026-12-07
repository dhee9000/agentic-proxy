/**
 * Live Drain Order: the soonest-reset-first ranking per provider, as the
 * selector would pick credentials right now. Read-only; sits above the
 * editable tier ladder on the Routing page.
 */

import { useEffect, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { useNow } from '@/hooks/useNow';
import { useAgenticSection } from '@/hooks/useAgenticSection';
import { maskIdentity } from '@/features/quota/pooled/mask';
import { parseAgenticTime } from '@/services/api/agenticQuota';
import {
  agenticObservabilityApi,
  type AgenticRoutingCandidate,
  type AgenticRoutingPlan,
} from '@/services/api/agenticObservability';
import { formatDuration, formatRelativePast } from '@/utils/agenticFormat';
import styles from './LiveDrainOrder.module.scss';

export const ROUTING_PROVIDERS = ['claude', 'codex'] as const;
export type RoutingProvider = (typeof ROUTING_PROVIDERS)[number];
type PlanByProvider = Partial<Record<RoutingProvider, AgenticRoutingPlan>>;

const PROVIDER_LABELS: Record<RoutingProvider, string> = {
  claude: 'Claude',
  codex: 'Codex',
};

const PROVIDER_COLORS: Record<RoutingProvider, string> = {
  claude: '#f0866a',
  codex: '#6ea8ff',
};

const fetchPlans = (): Promise<PlanByProvider> =>
  Promise.all(
    ROUTING_PROVIDERS.map((provider) =>
      agenticObservabilityApi.routingPlan(provider).then((plan) => [provider, plan] as const)
    )
  ).then((entries) => {
    const out: PlanByProvider = {};
    entries.forEach(([provider, plan]) => {
      out[provider] = plan;
    });
    return out;
  });

function candidateName(candidate: AgenticRoutingCandidate, showEmails: boolean): string {
  if (candidate.nickname) return candidate.nickname;
  const raw = candidate.email || candidate.auth_id;
  return showEmails ? raw : maskIdentity(raw);
}

export interface LiveDrainOrderProps {
  connected: boolean;
  showEmails: boolean;
  /** Bumped by the page when the board reloads so the plan follows. */
  reloadToken: number;
}

export function LiveDrainOrder({ connected, showEmails, reloadToken }: LiveDrainOrderProps) {
  const { t } = useTranslation();
  const nowMs = useNow();
  const [provider, setProvider] = useState<RoutingProvider>('claude');
  const [state, reload] = useAgenticSection(connected, fetchPlans);

  useEffect(() => {
    void reload();
  }, [reload, reloadToken]);

  // A stock backend has no plan endpoint; the board stands alone.
  if (state.available === false) return null;

  const plan = state.data?.[provider];
  const candidates = plan?.candidates ?? [];

  return (
    <section
      className={styles.card}
      aria-label={t('routing.drain_title')}
      style={{ '--plan-color': PROVIDER_COLORS[provider] } as CSSProperties}
    >
      <header className={styles.cardHeader}>
        <div className={styles.cardTitle}>
          <h2>{t('routing.drain_title')}</h2>
          {state.updatedAt > 0 && (
            <span className={styles.cardSub}>{formatRelativePast(state.updatedAt, nowMs)}</span>
          )}
        </div>
        <div className={styles.segment} role="tablist" aria-label={t('routing.drain_provider')}>
          {ROUTING_PROVIDERS.map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={id === provider}
              className={id === provider ? styles.segmentActive : styles.segmentButton}
              onClick={() => setProvider(id)}
            >
              {PROVIDER_LABELS[id]}
            </button>
          ))}
        </div>
      </header>

      {state.error && (
        <div className={styles.errorLine} role="alert">
          {t('routing.drain_error', { message: state.error })}
        </div>
      )}
      {state.available === null && !state.error && (
        <div className={styles.loadingNote}>{t('routing.drain_loading')}</div>
      )}

      {plan && (
        <>
          <div className={styles.planHeader}>
            <span>
              {t('routing.drain_strategy')}: <strong>{plan.strategy}</strong>
            </span>
            <span>
              {t('routing.drain_headroom')}: <strong>{Math.round(plan.headroom)}%</strong>
            </span>
            <span>{t('routing.drain_candidates', { count: candidates.length })}</span>
          </div>

          <ol className={styles.planList}>
            {candidates.length === 0 && (
              <li className={styles.planRow}>
                <span className={styles.muted}>{t('routing.drain_empty')}</span>
              </li>
            )}
            {candidates.map((candidate) => {
              const dim = candidate.disabled || candidate.exhausted || !candidate.available;
              const resetAt = parseAgenticTime(candidate.reset_at);
              const resetIn = resetAt ? formatDuration(resetAt - nowMs) : null;
              const pct = Math.max(0, Math.min(100, Math.round(candidate.remaining)));
              return (
                <li
                  key={candidate.auth_id}
                  className={`${styles.planRow} ${dim ? styles.planRowDim : ''}`}
                >
                  <span className={`${styles.rankBadge} ${candidate.rank === 1 && !dim ? styles.rankBadgeTop : ''}`}>
                    {candidate.rank}
                  </span>
                  <span className={styles.credName} title={showEmails ? candidate.auth_id : undefined}>
                    {candidateName(candidate, showEmails)}
                  </span>
                  <span className={styles.remainingCell}>
                    {candidate.known ? (
                      <>
                        <span className={styles.meter} aria-hidden="true">
                          <span style={{ width: `${pct}%` }} />
                        </span>
                        <span className={pct < 10 ? styles.remainingLow : styles.remainingValue}>
                          {t('routing.drain_remaining', { percent: pct })}
                        </span>
                      </>
                    ) : (
                      <span className={styles.muted}>{t('routing.drain_unknown')}</span>
                    )}
                  </span>
                  <span className={styles.mono}>{candidate.window_id || '—'}</span>
                  <span className={styles.mono} title={candidate.reset_at}>
                    {resetIn ?? '—'}
                  </span>
                  <span className={styles.reason} title={candidate.reason}>
                    {candidate.reason}
                  </span>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </section>
  );
}
