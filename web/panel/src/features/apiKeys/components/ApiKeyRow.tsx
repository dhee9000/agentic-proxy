import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { IconEye, IconEyeOff, IconPencil } from '@/components/ui/icons';
import { CopyButton } from '@/features/oauth/components/CopyButton';
import { evaluateApiKeyStrength, type ApiKeyStrengthTier } from '@/utils/apiKeyStrength';
import { maskApiKey } from '@/utils/format';
import { requestKeyHash, requestsPathForKey } from '../apiKeyHash';
import { UseWithPopover } from './UseWithPopover';
import styles from '../ApiKeys.module.scss';

const TIER_CLASS: Record<ApiKeyStrengthTier, string> = {
  weak: styles.chipWeak,
  fair: styles.chipFair,
  good: styles.chipGood,
  strong: styles.chipStrong,
};

interface ApiKeyRowProps {
  apiKey: string;
  apiBase: string;
  name?: string;
  /** Requests in the last 24h from the archive; undefined when the archive is off. */
  requests?: number;
  disabled?: boolean;
  onRename: (name: string) => boolean;
  onRevoke: () => void;
}

export function ApiKeyRow({ apiKey, apiBase, name, requests, disabled, onRename, onRevoke }: ApiKeyRowProps) {
  const { t } = useTranslation();
  const [revealed, setRevealed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name ?? '');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const { tier } = evaluateApiKeyStrength(apiKey);

  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  const startEdit = () => {
    setDraft(name ?? '');
    setEditing(true);
  };

  const commit = () => {
    if (!editing) return;
    setEditing(false);
    if (draft.trim() !== (name ?? '')) onRename(draft);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') commit();
    if (event.key === 'Escape') {
      setDraft(name ?? '');
      setEditing(false);
    }
  };

  return (
    <li className={styles.row}>
      <div className={styles.identity}>
        <div className={styles.nameLine}>
          {editing ? (
            <input
              ref={inputRef}
              className={styles.nameInput}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onBlur={commit}
              onKeyDown={onKeyDown}
              placeholder={t('api_keys.name_placeholder')}
              aria-label={t('api_keys.name_edit')}
              maxLength={80}
            />
          ) : (
            <button
              type="button"
              className={styles.nameButton}
              onClick={startEdit}
              title={t('api_keys.name_edit')}
              disabled={disabled}
            >
              <span className={name ? undefined : styles.nameUntitled}>{name || t('api_keys.name_untitled')}</span>
              <IconPencil size={12} aria-hidden="true" />
            </button>
          )}
          <span className={`${styles.chip} ${TIER_CLASS[tier]}`} title={t('api_keys.strength_label')}>
            <i className={styles.chipDot} aria-hidden="true" />
            {t(`config_management.visual.api_keys.strength.${tier}`)}
          </span>
          {requests !== undefined ? (
            <Link className={`${styles.chip} ${styles.chipLink}`} to={requestsPathForKey(apiKey)}>
              {t('api_keys.requests_24h', { count: requests })}
            </Link>
          ) : null}
        </div>
        <div className={styles.keyLine}>
          <code className={revealed ? `${styles.keyValue} ${styles.keyRevealed}` : styles.keyValue}>
            {revealed ? apiKey : maskApiKey(apiKey)}
          </code>
          <button
            type="button"
            className={styles.iconButton}
            onClick={() => setRevealed((value) => !value)}
            aria-pressed={revealed}
            aria-label={t(revealed ? 'api_keys.hide' : 'api_keys.reveal')}
            title={t(revealed ? 'api_keys.hide' : 'api_keys.reveal')}
          >
            {revealed ? <IconEyeOff size={14} /> : <IconEye size={14} />}
          </button>
          <CopyButton value={apiKey} label={t('api_keys.copy')} />
        </div>
      </div>
      <div className={styles.actions}>
        <UseWithPopover apiBase={apiBase} apiKey={apiKey} />
        <Link
          className={styles.actionButton}
          to={requestsPathForKey(apiKey)}
          title={t('api_keys.view_requests_hint', { hash: requestKeyHash(apiKey) })}
        >
          {t('api_keys.view_requests')}
        </Link>
        <button type="button" className={styles.dangerButton} onClick={onRevoke} disabled={disabled}>
          {t('api_keys.revoke')}
        </button>
      </div>
    </li>
  );
}
