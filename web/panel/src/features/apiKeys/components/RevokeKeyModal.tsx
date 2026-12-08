import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { maskApiKey } from '@/utils/format';
import styles from '../ApiKeys.module.scss';

interface RevokeKeyModalProps {
  apiKey: string | null;
  name?: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function RevokeKeyModal({ apiKey, name, busy, onCancel, onConfirm }: RevokeKeyModalProps) {
  const { t } = useTranslation();
  const label = name || t('api_keys.name_untitled');
  return (
    <Modal
      open={apiKey !== null}
      onClose={onCancel}
      title={t('api_keys.revoke_title')}
      closeDisabled={busy}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" onClick={onConfirm} loading={busy}>
            {t('api_keys.revoke_confirm')}
          </Button>
        </>
      }
    >
      <p className={styles.dialogBody}>
        {t('api_keys.revoke_desc', { name: label })}{' '}
        <span className={styles.revokeKey}>{maskApiKey(apiKey ?? '')}</span>
      </p>
    </Modal>
  );
}
