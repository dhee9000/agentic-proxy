import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { CopyButton } from '@/features/oauth/components/CopyButton';
import { generateSecureApiKey } from '@/utils/apiKey';
import { validateApiKeyInput, type ApiKeyInputError } from '../apiKeyForm';
import { ApiKeyValueField } from './ApiKeyValueField';
import { UseWithPopover } from './UseWithPopover';
import styles from '../ApiKeys.module.scss';

const ERROR_KEYS: Record<ApiKeyInputError, string> = {
  empty: 'api_keys.error_empty',
  invalid: 'api_keys.error_invalid',
  duplicate: 'api_keys.error_duplicate',
};

interface CreateKeyModalProps {
  open: boolean;
  apiBase: string;
  existing: readonly string[];
  saving: boolean;
  onClose: () => void;
  /** Writes the key to the hub and stores the nickname; rejects on failure. */
  onCreate: (apiKey: string, name: string) => Promise<void>;
}

/**
 * Two-step dialog: generate (or paste) and name a key, save it to the hub,
 * then show it once in full with copy and the client snippets.
 */
export function CreateKeyModal({ open, apiBase, existing, saving, onClose, onCreate }: CreateKeyModalProps) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [created, setCreated] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName('');
    setValue(generateSecureApiKey());
    setError('');
    setCreated(null);
  }, [open]);

  const submit = async () => {
    const trimmed = value.trim();
    const code = validateApiKeyInput(trimmed, existing);
    if (code) {
      setError(t(ERROR_KEYS[code]));
      return;
    }
    setError('');
    try {
      await onCreate(trimmed, name);
      setCreated(trimmed);
    } catch (err: unknown) {
      setError(t('api_keys.error_save', { message: err instanceof Error ? err.message : String(err) }));
    }
  };

  const title = created ? t('api_keys.created_title') : t('api_keys.create_title');

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      closeDisabled={saving}
      footer={
        created ? (
          <Button onClick={onClose}>{t('api_keys.created_done')}</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose} disabled={saving}>
              {t('common.cancel')}
            </Button>
            <Button onClick={() => void submit()} loading={saving}>
              {t('api_keys.create_submit')}
            </Button>
          </>
        )
      }
    >
      {created ? (
        <>
          <p className={styles.dialogBody}>{t('api_keys.created_desc')}</p>
          <div className={styles.revealBox}>
            <code>{created}</code>
            <CopyButton value={created} label={t('api_keys.copy')} />
          </div>
          <div className={styles.createdActions}>
            <UseWithPopover apiBase={apiBase} apiKey={created} />
          </div>
        </>
      ) : (
        <>
          <Input
            label={t('api_keys.create_name_label')}
            hint={t('api_keys.create_name_hint')}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t('api_keys.create_name_placeholder')}
            disabled={saving}
            autoFocus
          />
          <ApiKeyValueField
            value={value}
            onChange={(next) => {
              setValue(next);
              setError('');
            }}
            label={t('api_keys.create_key_label')}
            hint={t('api_keys.create_key_hint')}
            placeholder={t('api_keys.create_key_placeholder')}
            error={error}
            disabled={saving}
          />
          <p className={styles.dialogNote}>{t('api_keys.create_note')}</p>
        </>
      )}
    </Modal>
  );
}
