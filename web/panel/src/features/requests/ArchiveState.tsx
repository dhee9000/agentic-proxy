/**
 * Disabled / unreachable / unsupported / loading states shared by the
 * Requests and Insights pages. Says what to do next, per the design spec.
 */

import { useTranslation } from 'react-i18next';
import type { ArchiveAvailability } from './useRequests';
import styles from './Requests.module.scss';

interface ArchiveStateProps {
  availability: ArchiveAvailability;
  error: string;
  loading: boolean;
}

export function ArchiveState({ availability, error, loading }: ArchiveStateProps) {
  const { t } = useTranslation();
  if (availability === 'disabled') {
    return (
      <div className={styles.stateNote}>
        <strong>{t('requests.disabled_title')}</strong>
        <span>{t('requests.disabled_hint')}</span>
      </div>
    );
  }
  if (availability === 'unsupported') {
    return <div className={styles.stateNote}>{t('requests.unsupported')}</div>;
  }
  if (availability === 'unreachable') {
    return (
      <div className={styles.errorLine} role="alert">
        <strong>{t('requests.unreachable_title')}</strong> {error}
      </div>
    );
  }
  if (error) {
    return (
      <div className={styles.errorLine} role="alert">
        {error}
      </div>
    );
  }
  if (loading || availability === 'unknown') {
    return <p className={styles.loadingNote}>{t('requests.loading')}</p>;
  }
  return null;
}
