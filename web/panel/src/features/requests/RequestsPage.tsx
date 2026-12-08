/**
 * Requests page (agentic-proxy): the ClickHouse request archive plus the live
 * session audit. Period and filters live in the header; the table is dense;
 * a row opens the drawer.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { IconEye, IconEyeOff, IconRefreshCw, IconSearch } from '@/components/ui/icons';
import { Select } from '@/components/ui/Select';
import { useHeaderRefresh } from '@/hooks/useHeaderRefresh';
import { useAuthStore } from '@/stores';
import { useShowEmails } from '@/features/quota/pooled/showEmails';
import headerStyles from '@/features/quota/components/QuotaHeader.module.scss';
import agenticStyles from '@/features/quota/components/QuotaHeaderAgentic.module.scss';
import type { PeriodSelection, RequestFilters } from '@/services/api/agenticRequests';
import { PeriodControl } from './PeriodControl';
import { RequestsTable } from './RequestsTable';
import { RequestDrawer } from './RequestDrawer';
import { ArchiveState } from './ArchiveState';
import { SessionsTab } from './SessionsTab';
import { useSessions } from './useSessions';
import { DEFAULT_PERIOD } from './period';
import { useRequests } from './useRequests';
import styles from './Requests.module.scss';

const STATUS_OPTIONS: { value: NonNullable<RequestFilters['status']>; labelKey: string }[] = [
  { value: '', labelKey: 'requests.status_all' },
  { value: 'ok', labelKey: 'requests.status_ok' },
  { value: 'failed', labelKey: 'requests.status_failed' },
  { value: '2xx', labelKey: 'requests.status_2xx' },
  { value: '4xx', labelKey: 'requests.status_4xx' },
  { value: '5xx', labelKey: 'requests.status_5xx' },
];

type Tab = 'requests' | 'sessions';

export function RequestsPage() {
  const { t, i18n } = useTranslation();
  const connectionStatus = useAuthStore((state) => state.connectionStatus);
  const connected = connectionStatus === 'connected';
  const [showEmails, toggleShowEmails] = useShowEmails();
  const [period, setPeriod] = useState<PeriodSelection>(DEFAULT_PERIOD);
  // `?key=<api_key_hash prefix>` deep-links from the API Keys page; it is the only URL-backed filter.
  const [searchParams, setSearchParams] = useSearchParams();
  const initialKey = searchParams.get('key')?.trim() ?? '';
  const [filters, setFilters] = useState<RequestFilters>(initialKey ? { key: initialKey } : {});
  const [draft, setDraft] = useState<RequestFilters>(initialKey ? { key: initialKey } : {});
  const filterKey = filters.key?.trim() ?? '';
  useEffect(() => {
    if ((searchParams.get('key') ?? '') === filterKey) return;
    const next = new URLSearchParams(searchParams);
    if (filterKey) next.set('key', filterKey);
    else next.delete('key');
    setSearchParams(next, { replace: true });
  }, [filterKey, searchParams, setSearchParams]);
  const [tab, setTab] = useState<Tab>('requests');
  const [sessionsToken, setSessionsToken] = useState(0);
  const { list, reload: reloadList, loadMore, selectedId, setSelectedId, detail } = useRequests(
    connected,
    period,
    filters
  );
  const sessions = useSessions(connected, sessionsToken);
  const sessionCount = sessions.data?.summary.sessions ?? 0;

  const reload = useCallback(async () => {
    setSessionsToken((token) => token + 1);
    await reloadList();
  }, [reloadList]);

  useHeaderRefresh(reload, connected);

  const providers = useMemo(() => {
    const seen = new Set<string>(['claude', 'codex']);
    list.rows.forEach((row) => {
      if (row.provider) seen.add(row.provider);
    });
    if (filters.provider) seen.add(filters.provider);
    return [
      { value: '', label: t('requests.provider_all') },
      ...[...seen].sort().map((value) => ({ value, label: value })),
    ];
  }, [filters.provider, list.rows, t]);

  const models = useMemo(() => {
    const seen = new Set<string>();
    list.rows.forEach((row) => {
      if (row.model) seen.add(row.model);
    });
    return [...seen].sort();
  }, [list.rows]);

  const applyDraft = () => {
    setFilters((prev) => ({
      ...prev,
      model: draft.model,
      auth: draft.auth,
      client: draft.client,
      key: draft.key,
    }));
  };

  const setText = (key: 'model' | 'auth' | 'client' | 'key') => (event: React.ChangeEvent<HTMLInputElement>) => {
    setDraft((prev) => ({ ...prev, [key]: event.target.value }));
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') applyDraft();
  };

  const withDate = period.preset !== '1h';
  const busy = list.loading || list.loadingMore || sessions.loading;

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: 'requests', label: t('requests.tab_requests') },
    { id: 'sessions', label: t('requests.tab_sessions'), count: sessionCount || undefined },
  ];

  return (
    <div className={styles.page}>
      <header className={headerStyles.header}>
        <div className={headerStyles.copy}>
          <h1 className={headerStyles.title}>{t('requests.title')}</h1>
          <p className={headerStyles.meta}>
            {tab === 'requests' ? (
              <>
                <span
                  className={list.availability === 'ok' ? headerStyles.metaLoaded : headerStyles.metaMuted}
                >
                  {list.availability === 'ok'
                    ? t('requests.meta_rows', { count: list.rows.length })
                    : t(`requests.availability_${list.availability}`)}
                </span>
                {list.nextCursor && (
                  <>
                    <span className={headerStyles.metaDot}>·</span>
                    <span className={headerStyles.metaMuted}>{t('requests.meta_more')}</span>
                  </>
                )}
              </>
            ) : (
              <span className={sessions.available ? headerStyles.metaLoaded : headerStyles.metaMuted}>
                {t('requests.meta_sessions', { count: sessionCount })}
              </span>
            )}
          </p>
        </div>
        <div className={headerStyles.actions}>
          <div className={styles.tabs} role="tablist" aria-label={t('requests.tabs')}>
            {tabs.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                className={tab === item.id ? styles.tabActive : styles.tab}
                onClick={() => setTab(item.id)}
              >
                {item.label}
                {item.count !== undefined && <span className={styles.tabCount}>{item.count}</span>}
              </button>
            ))}
          </div>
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
            onClick={() => void reload()}
            disabled={!connected || busy}
          >
            <IconRefreshCw
              size={14}
              className={list.loading || sessions.loading ? headerStyles.spinning : undefined}
            />
            {t('requests.refresh')}
          </button>
        </div>
      </header>

      {tab === 'sessions' && <SessionsTab state={sessions} showEmails={showEmails} />}

      {tab === 'requests' && (
        <>
          <div className={styles.filters} role="search" aria-label={t('requests.filters')}>
            <PeriodControl value={period} onChange={setPeriod} disabled={!connected} />
            <Select
              value={filters.provider ?? ''}
              options={providers}
              onChange={(value) => setFilters((prev) => ({ ...prev, provider: value }))}
              ariaLabel={t('requests.filter_provider')}
              size="sm"
              className={styles.filterSelect}
            />
            <Select
              value={filters.status ?? ''}
              options={STATUS_OPTIONS.map((option) => ({ value: option.value, label: t(option.labelKey) }))}
              onChange={(value) =>
                setFilters((prev) => ({ ...prev, status: value as RequestFilters['status'] }))
              }
              ariaLabel={t('requests.filter_status')}
              size="sm"
              className={styles.filterSelect}
            />
            <input
              className={styles.filterInput}
              list="agentic-requests-models"
              placeholder={t('requests.filter_model')}
              aria-label={t('requests.filter_model')}
              value={draft.model ?? ''}
              onChange={setText('model')}
              onBlur={applyDraft}
              onKeyDown={onKeyDown}
            />
            <datalist id="agentic-requests-models">
              {models.map((model) => (
                <option key={model} value={model} />
              ))}
            </datalist>
            <input
              className={styles.filterInput}
              placeholder={t('requests.filter_account')}
              aria-label={t('requests.filter_account')}
              value={draft.auth ?? ''}
              onChange={setText('auth')}
              onBlur={applyDraft}
              onKeyDown={onKeyDown}
            />
            <input
              className={styles.filterInput}
              placeholder={t('requests.filter_client')}
              aria-label={t('requests.filter_client')}
              value={draft.client ?? ''}
              onChange={setText('client')}
              onBlur={applyDraft}
              onKeyDown={onKeyDown}
            />
            <input
              className={styles.filterInput}
              placeholder={t('requests.filter_key')}
              aria-label={t('requests.filter_key')}
              value={draft.key ?? ''}
              onChange={setText('key')}
              onBlur={applyDraft}
              onKeyDown={onKeyDown}
            />
            <button type="button" className={styles.applyButton} onClick={applyDraft} disabled={!connected}>
              <IconSearch size={13} />
              {t('requests.apply')}
            </button>
          </div>

          <section className={styles.card} aria-label={t('requests.title')}>
            <ArchiveState
              availability={list.availability}
              error={list.error}
              loading={list.loading && list.rows.length === 0}
            />
            {list.availability === 'ok' && list.rows.length === 0 && !list.loading && (
              <p className={styles.emptyNote}>{t('requests.empty')}</p>
            )}
            {list.rows.length > 0 && (
              <RequestsTable
                rows={list.rows}
                showEmails={showEmails}
                selectedId={selectedId}
                onSelect={setSelectedId}
                withDate={withDate}
                locale={i18n.language}
              />
            )}
            {list.nextCursor && (
              <div className={styles.loadMoreRow}>
                <button
                  type="button"
                  className={styles.loadMore}
                  onClick={loadMore}
                  disabled={list.loadingMore}
                >
                  {list.loadingMore ? t('requests.loading') : t('requests.load_more')}
                </button>
              </div>
            )}
          </section>
        </>
      )}

      <RequestDrawer
        open={selectedId !== null}
        onClose={() => setSelectedId(null)}
        state={detail}
        showEmails={showEmails}
        locale={i18n.language}
      />
    </div>
  );
}

export default RequestsPage;
