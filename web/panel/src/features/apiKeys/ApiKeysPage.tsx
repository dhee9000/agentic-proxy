/**
 * API Keys page (agentic-proxy): the access keys clients use to call the hub
 * (`api-keys` in config). One card, one row per key, with the local nickname,
 * the masked key, strength, 24h traffic when the archive is on, and copy-ready
 * client snippets. Writes go straight to the hub config.
 */

import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconPlus, IconRefreshCw } from '@/components/ui/icons';
import { useHeaderRefresh } from '@/hooks/useHeaderRefresh';
import { useAuthStore, useNotificationStore } from '@/stores';
import headerStyles from '@/features/quota/components/QuotaHeader.module.scss';
import agenticStyles from '@/features/quota/components/QuotaHeaderAgentic.module.scss';
import { ApiKeyRow } from './components/ApiKeyRow';
import { CreateKeyModal } from './components/CreateKeyModal';
import { RevokeKeyModal } from './components/RevokeKeyModal';
import { requestKeyHash } from './apiKeyHash';
import { useApiKeyNames } from './useApiKeyNames';
import { useApiKeys } from './useApiKeys';
import { useKeyRequestCounts } from './useKeyRequestCounts';
import styles from './ApiKeys.module.scss';

const CLIENTS = ['Claude Code', 'Codex', 'T3 Code'];

export function ApiKeysPage() {
  const apiBase = useAuthStore((state) => state.apiBase);
  // Names and keys are scoped to one hub; remount on a connection switch.
  return <ScopedApiKeysPage key={apiBase} apiBase={apiBase} />;
}

function ScopedApiKeysPage({ apiBase }: { apiBase: string }) {
  const { t } = useTranslation();
  const connectionStatus = useAuthStore((state) => state.connectionStatus);
  const connected = connectionStatus === 'connected';
  const showNotification = useNotificationStore((state) => state.showNotification);
  const data = useApiKeys(connected);
  const names = useApiKeyNames(apiBase);
  const [usageToken, setUsageToken] = useState(0);
  const counts = useKeyRequestCounts(connected, usageToken);
  const [createOpen, setCreateOpen] = useState(false);
  const [revoking, setRevoking] = useState<string | null>(null);

  const reloadKeys = data.reload;
  const refreshNames = names.refresh;
  const reload = useCallback(async () => {
    setUsageToken((token) => token + 1);
    refreshNames();
    await reloadKeys();
  }, [refreshNames, reloadKeys]);

  useHeaderRefresh(reload, connected);

  const create = async (apiKey: string, name: string) => {
    await data.addKey(apiKey);
    if (!names.rename(apiKey, name)) showNotification(t('api_keys.name_save_error'), 'warning');
  };

  const confirmRevoke = async () => {
    if (!revoking) return;
    const key = revoking;
    try {
      await data.removeKey(key);
      names.rename(key, '');
      setRevoking(null);
      showNotification(t('api_keys.revoked'), 'success');
    } catch (err: unknown) {
      showNotification(
        t('api_keys.error_save', { message: err instanceof Error ? err.message : String(err) }),
        'error'
      );
    }
  };

  const rename = (apiKey: string) => (name: string) => {
    const ok = names.rename(apiKey, name);
    if (!ok) showNotification(t('api_keys.name_save_error'), 'error');
    return ok;
  };

  const busy = data.loading || data.saving;
  const count = data.keys.length;

  return (
    <div className={styles.page}>
      <header className={headerStyles.header}>
        <div className={headerStyles.copy}>
          <h1 className={headerStyles.title}>{t('api_keys.title')}</h1>
          <p className={headerStyles.meta}>
            <span className={data.loaded ? headerStyles.metaLoaded : headerStyles.metaMuted}>
              {data.loaded ? t('api_keys.meta_count', { count }) : t('api_keys.meta_loading')}
            </span>
            <span className={headerStyles.metaDot}>·</span>
            <span className={headerStyles.metaMuted}>{t('api_keys.description')}</span>
          </p>
        </div>
        <div className={headerStyles.actions}>
          <button
            type="button"
            className={agenticStyles.secondaryAction}
            onClick={() => void reload()}
            disabled={!connected || busy}
          >
            <IconRefreshCw size={14} className={data.loading ? headerStyles.spinning : undefined} />
            {t('common.refresh')}
          </button>
          <button
            type="button"
            className={headerStyles.primaryAction}
            onClick={() => setCreateOpen(true)}
            disabled={!connected || busy}
          >
            <IconPlus size={14} />
            {t('api_keys.create')}
          </button>
        </div>
      </header>

      <section className={styles.card} aria-label={t('api_keys.title')}>
        {data.error ? (
          <p className={styles.stateNote}>
            <span className={styles.errorLine}>{t('api_keys.error_load', { message: data.error })}</span>
          </p>
        ) : null}
        {!data.error && !data.loaded ? <p className={styles.stateNote}>{t('common.loading')}</p> : null}
        {data.loaded && count === 0 ? (
          <div className={styles.empty}>
            <h2 className={styles.emptyTitle}>{t('api_keys.empty_title')}</h2>
            <p className={styles.emptyBody}>{t('api_keys.empty_body')}</p>
            <p className={styles.emptyBody}>{t('api_keys.empty_attribution')}</p>
            <ul className={styles.emptyClients} aria-label={t('api_keys.empty_clients')}>
              {CLIENTS.map((client) => (
                <li key={client} className={styles.chip}>
                  {client}
                </li>
              ))}
            </ul>
            <button
              type="button"
              className={headerStyles.primaryAction}
              onClick={() => setCreateOpen(true)}
              disabled={!connected || busy}
            >
              <IconPlus size={14} />
              {t('api_keys.create')}
            </button>
          </div>
        ) : null}
        {count > 0 ? (
          <ul className={styles.list}>
            {data.keys.map((apiKey, index) => (
              <ApiKeyRow
                // A config list can repeat a key; the index keeps React keys unique.
                key={`${index}:${apiKey}`}
                apiKey={apiKey}
                apiBase={apiBase}
                name={names.nameFor(apiKey)}
                requests={counts ? (counts.get(requestKeyHash(apiKey)) ?? 0) : undefined}
                disabled={!connected || data.saving}
                onRename={rename(apiKey)}
                onRevoke={() => setRevoking(apiKey)}
              />
            ))}
          </ul>
        ) : null}
      </section>

      <CreateKeyModal
        open={createOpen}
        apiBase={apiBase}
        existing={data.keys}
        saving={data.saving}
        onClose={() => setCreateOpen(false)}
        onCreate={create}
      />
      <RevokeKeyModal
        apiKey={revoking}
        name={revoking ? names.nameFor(revoking) : undefined}
        busy={data.saving}
        onCancel={() => setRevoking(null)}
        onConfirm={() => void confirmRevoke()}
      />
    </div>
  );
}

export default ApiKeysPage;
