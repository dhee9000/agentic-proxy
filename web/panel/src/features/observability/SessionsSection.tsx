/**
 * Sessions audit: summary KPI strip plus a sortable table of sessions
 * (most recent first by default). Credential ids are masked unless the
 * shared "Show emails" preference is on.
 */

import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconChevronDown, IconChevronUp } from '@/components/ui/icons';
import { useNow } from '@/hooks/useNow';
import { maskIdentity } from '@/features/quota/pooled/mask';
import { parseAgenticTime } from '@/services/api/agenticQuota';
import type { AgenticSession, AgenticSessionsResponse } from '@/services/api/agenticObservability';
import type { SectionState } from './useObservability';
import { formatCompact, formatPercent, formatRelativePast } from './format';
import styles from './Observability.module.scss';

export interface SessionsSectionProps {
  state: SectionState<AgenticSessionsResponse>;
  showEmails: boolean;
}

type SortKey =
  | 'last_seen'
  | 'session_id'
  | 'provider'
  | 'model'
  | 'auth_id'
  | 'auth_switches'
  | 'requests'
  | 'input_tokens'
  | 'output_tokens'
  | 'cache_read_tokens'
  | 'cache_write_tokens'
  | 'cache_hit_ratio';

const NUMERIC_KEYS: ReadonlySet<SortKey> = new Set([
  'auth_switches',
  'requests',
  'input_tokens',
  'output_tokens',
  'cache_read_tokens',
  'cache_write_tokens',
  'cache_hit_ratio',
]);

const COLUMNS: { key: SortKey; labelKey: string; numeric: boolean }[] = [
  { key: 'last_seen', labelKey: 'observability.col_last_seen', numeric: false },
  { key: 'session_id', labelKey: 'observability.col_session', numeric: false },
  { key: 'provider', labelKey: 'observability.col_provider', numeric: false },
  { key: 'model', labelKey: 'observability.col_model', numeric: false },
  { key: 'auth_id', labelKey: 'observability.col_credential', numeric: false },
  { key: 'auth_switches', labelKey: 'observability.col_switches', numeric: true },
  { key: 'requests', labelKey: 'observability.col_requests', numeric: true },
  { key: 'input_tokens', labelKey: 'observability.col_input', numeric: true },
  { key: 'output_tokens', labelKey: 'observability.col_output', numeric: true },
  { key: 'cache_read_tokens', labelKey: 'observability.col_cache_read', numeric: true },
  { key: 'cache_write_tokens', labelKey: 'observability.col_cache_write', numeric: true },
  { key: 'cache_hit_ratio', labelKey: 'observability.col_cache_hit', numeric: true },
];

function sortValue(session: AgenticSession, key: SortKey): number | string {
  if (key === 'last_seen') return parseAgenticTime(session.last_seen) ?? 0;
  if (NUMERIC_KEYS.has(key)) return Number(session[key] ?? 0);
  return String(session[key] ?? '').toLowerCase();
}

export function SessionsSection({ state, showEmails }: SessionsSectionProps) {
  const { t } = useTranslation();
  const nowMs = useNow();
  const [sortKey, setSortKey] = useState<SortKey>('last_seen');
  const [sortDesc, setSortDesc] = useState(true);

  const sessions = useMemo(() => {
    const rows = [...(state.data?.sessions ?? [])];
    rows.sort((a, b) => {
      const av = sortValue(a, sortKey);
      const bv = sortValue(b, sortKey);
      const cmp = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv));
      return sortDesc ? -cmp : cmp;
    });
    return rows;
  }, [state.data, sortKey, sortDesc]);

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortDesc((prev) => !prev);
      return;
    }
    setSortKey(key);
    setSortDesc(key === 'last_seen' || NUMERIC_KEYS.has(key));
  };

  const summary = state.data?.summary;
  const credentialLabel = (session: AgenticSession) => {
    const raw = session.auth_id || session.auth_index || '';
    if (!raw) return '—';
    return showEmails ? raw : maskIdentity(raw);
  };

  return (
    <section className={styles.card} aria-label={t('observability.sessions_section')}>
      <header className={styles.cardHeader}>
        <div className={styles.cardTitle}>
          <h2>{t('observability.sessions_section')}</h2>
          {state.updatedAt > 0 && (
            <span className={styles.cardSub}>{formatRelativePast(state.updatedAt, nowMs)}</span>
          )}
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

      {summary && (
        <dl className={styles.kpis}>
          <div>
            <dt>{t('observability.kpi_sessions')}</dt>
            <dd>{formatCompact(summary.sessions)}</dd>
          </div>
          <div className={summary.sessions_with_auth_switches > 0 ? styles.kpiBad : undefined}>
            <dt>{t('observability.kpi_switched')}</dt>
            <dd>
              {formatCompact(summary.sessions_with_auth_switches)}{' '}
              <span className={styles.kpiNote}>
                {summary.sessions > 0
                  ? formatPercent(summary.sessions_with_auth_switches / summary.sessions)
                  : ''}
              </span>
            </dd>
          </div>
          <div>
            <dt>{t('observability.kpi_cache_hit')}</dt>
            <dd>{formatPercent(summary.cache_hit_ratio)}</dd>
          </div>
          <div>
            <dt>{t('observability.kpi_cache_read')}</dt>
            <dd>{formatCompact(summary.cache_read_tokens)}</dd>
          </div>
          <div>
            <dt>{t('observability.kpi_cache_write')}</dt>
            <dd>{formatCompact(summary.cache_write_tokens)}</dd>
          </div>
          <div>
            <dt>{t('observability.kpi_input')}</dt>
            <dd>{formatCompact(summary.input_tokens)}</dd>
          </div>
        </dl>
      )}

      {state.available && (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                {COLUMNS.map((column) => {
                  const active = column.key === sortKey;
                  return (
                    <th key={column.key} className={column.numeric ? styles.num : undefined} aria-sort={active ? (sortDesc ? 'descending' : 'ascending') : 'none'}>
                      <button
                        type="button"
                        className={`${styles.sortButton} ${active ? styles.sortActive : ''}`}
                        onClick={() => toggleSort(column.key)}
                      >
                        {t(column.labelKey)}
                        {active && (sortDesc ? <IconChevronDown size={12} /> : <IconChevronUp size={12} />)}
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {sessions.length === 0 && (
                <tr className={styles.emptyRow}>
                  <td colSpan={COLUMNS.length}>{t('observability.sessions_empty')}</td>
                </tr>
              )}
              {sessions.map((session) => {
                const lastSeen = parseAgenticTime(session.last_seen);
                return (
                  <tr key={`${session.provider}|${session.session_id}`}>
                    <td className={styles.muted} title={session.last_seen}>
                      {lastSeen ? formatRelativePast(lastSeen, nowMs) : '—'}
                    </td>
                    <td>
                      <span className={styles.sessionId} title={session.session_id}>
                        {session.session_id}
                      </span>
                    </td>
                    <td className={styles.mono}>{session.provider}</td>
                    <td className={styles.mono}>{session.model || '—'}</td>
                    <td>
                      <span className={styles.credName} title={showEmails ? session.auth_id : undefined}>
                        {credentialLabel(session)}
                      </span>
                    </td>
                    <td className={styles.num}>
                      {session.auth_switches > 0 ? (
                        <span className={styles.switchBadge}>{session.auth_switches}</span>
                      ) : (
                        <span className={styles.muted}>0</span>
                      )}
                    </td>
                    <td className={styles.num}>
                      {formatCompact(session.requests)}
                      {session.failures > 0 && (
                        <span className={styles.bad} title={t('observability.col_failures')}>
                          {' '}
                          / {session.failures}
                        </span>
                      )}
                    </td>
                    <td className={styles.num}>{formatCompact(session.input_tokens)}</td>
                    <td className={styles.num}>{formatCompact(session.output_tokens)}</td>
                    <td className={styles.num}>{formatCompact(session.cache_read_tokens)}</td>
                    <td className={styles.num}>{formatCompact(session.cache_write_tokens)}</td>
                    <td className={`${styles.num} ${session.cache_hit_ratio >= 0.5 ? styles.good : ''}`}>
                      {formatPercent(session.cache_hit_ratio)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
