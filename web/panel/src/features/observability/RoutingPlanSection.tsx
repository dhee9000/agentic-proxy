/**
 * Routing plan: the soonest-reset-first drain order per provider, as the
 * selector would rank credentials right now.
 */

import { useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { useNow } from '@/hooks/useNow';
import { maskIdentity } from '@/features/quota/pooled/mask';
import { parseAgenticTime } from '@/services/api/agenticQuota';
import type { AgenticRoutingCandidate, AgenticRoutingPlan } from '@/services/api/agenticObservability';
import { ROUTING_PROVIDERS, type RoutingProvider, type SectionState } from './useObservability';
import { formatDuration, formatRelativePast } from './format';
import styles from './Observability.module.scss';

export interface RoutingPlanSectionProps {
  state: SectionState<Partial<Record<RoutingProvider, AgenticRoutingPlan>>>;
  showEmails: boolean;
}

const PROVIDER_LABELS: Record<RoutingProvider, string> = {
  claude: 'Claude',
  codex: 'Codex',
};

const PROVIDER_COLORS: Record<RoutingProvider, string> = {
  claude: '#f0866a',
  codex: '#6ea8ff',
};

function candidateName(candidate: AgenticRoutingCandidate, showEmails: boolean): string {
  if (candidate.nickname) return candidate.nickname;
  const raw = candidate.email || candidate.auth_id;
  return showEmails ? raw : maskIdentity(raw);
}

export function RoutingPlanSection({ state, showEmails }: RoutingPlanSectionProps) {
  const { t } = useTranslation();
  const nowMs = useNow();
  const [provider, setProvider] = useState<RoutingProvider>('claude');
  const plan = state.data?.[provider];
  const candidates = plan?.candidates ?? [];

  return (
    <section
      className={styles.card}
      aria-label={t('observability.routing_section')}
      style={{ '--plan-color': PROVIDER_COLORS[provider] } as CSSProperties}
    >
      <header className={styles.cardHeader}>
        <div className={styles.cardTitle}>
          <h2>{t('observability.routing_section')}</h2>
          {state.updatedAt > 0 && (
            <span className={styles.cardSub}>{formatRelativePast(state.updatedAt, nowMs)}</span>
          )}
        </div>
        <div className={styles.segment} role="tablist" aria-label={t('observability.routing_provider')}>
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
          {state.error}
        </div>
      )}
      {state.available === false && (
        <div className={styles.disabledNote}>{t('observability.unavailable')}</div>
      )}
      {state.available === null && !state.error && (
        <div className={styles.loadingNote}>{t('observability.loading')}</div>
      )}

      {plan && (
        <>
          <div className={styles.planHeader}>
            <span>
              {t('observability.routing_strategy')}: <strong>{plan.strategy}</strong>
            </span>
            <span>
              {t('observability.routing_headroom')}: <strong>{Math.round(plan.headroom)}%</strong>
            </span>
            <span>{t('observability.routing_candidates', { count: candidates.length })}</span>
          </div>

          <ol className={styles.planList}>
            {candidates.length === 0 && (
              <li className={styles.planRow}>
                <span className={styles.muted}>{t('observability.routing_empty')}</span>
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
                          {t('observability.routing_remaining', { percent: pct })}
                        </span>
                      </>
                    ) : (
                      <span className={styles.muted}>{t('observability.routing_unknown')}</span>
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
