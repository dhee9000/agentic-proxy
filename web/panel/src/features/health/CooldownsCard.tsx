/**
 * Cooldowns card: every credential the router is currently holding back,
 * with the reason, the upstream status and a countdown, plus the existing
 * "Clear cooldown" action (POST routing/cooldown/reset).
 */

import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { SectionState } from '@/hooks/useAgenticSection';
import { cooldownReasonKey, cooldownRemainingSeconds } from '@/features/authFiles/cooldowns';
import { maskIdentity } from '@/features/quota/pooled/mask';
import { useNotificationStore } from '@/stores';
import type { AuthFileCooldown, AuthFileItem } from '@/types/authFile';
import { getErrorMessage } from '@/utils/helpers';
import { formatDuration } from '@/utils/agenticFormat';
import styles from './HubHealth.module.scss';

export interface CooldownsCardProps {
  state: SectionState<AuthFileItem[]>;
  showEmails: boolean;
  nowMs: number;
  clearingIndex: string | null;
  disableControls: boolean;
  onClear: (authIndex: string) => Promise<void>;
}

interface CooldownRow {
  key: string;
  file: AuthFileItem;
  record: AuthFileCooldown;
  remainingSeconds: number;
}

function credentialName(file: AuthFileItem, showEmails: boolean): string {
  if (file.note) return file.note;
  const raw = file.email || file.name;
  return showEmails ? raw : maskIdentity(raw);
}

export function CooldownsCard({ state, showEmails, nowMs, clearingIndex, disableControls, onClear }: CooldownsCardProps) {
  const { t } = useTranslation();
  const showNotification = useNotificationStore((store) => store.showNotification);
  const showConfirmation = useNotificationStore((store) => store.showConfirmation);

  const rows = useMemo<CooldownRow[]>(() => {
    const out: CooldownRow[] = [];
    (state.data ?? []).forEach((file) => {
      const snapshot = file.cooldownSnapshot;
      if (!snapshot?.records) return;
      snapshot.records.forEach((record, index) => {
        const remainingSeconds = cooldownRemainingSeconds(record, snapshot.receivedAtMs, nowMs);
        if (remainingSeconds <= 0) return;
        out.push({ key: `${file.name}|${record.scope}|${record.modelKey ?? ''}|${index}`, file, record, remainingSeconds });
      });
    });
    out.sort((a, b) => a.remainingSeconds - b.remainingSeconds);
    return out;
  }, [state.data, nowMs]);

  const confirmClear = (row: CooldownRow) => {
    const authIndex = row.file.authIndex != null ? String(row.file.authIndex) : '';
    if (!authIndex) return;
    const name = credentialName(row.file, showEmails);
    showConfirmation({
      title: t('auth_files.cooldown_reset_title'),
      message: t('auth_files.cooldown_reset_confirm', { name }),
      confirmText: t('auth_files.cooldown_reset_button'),
      cancelText: t('common.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        try {
          await onClear(authIndex);
          showNotification(t('auth_files.cooldown_reset_success', { name }), 'success');
        } catch (err) {
          showNotification(
            t('auth_files.cooldown_reset_failed', { name, message: getErrorMessage(err, t('common.unknown_error')) }),
            'error'
          );
        }
      },
    });
  };

  return (
    <section className={styles.card} aria-label={t('health.cooldowns_section')}>
      <header className={styles.cardHeader}>
        <div className={styles.cardTitle}>
          <h2>{t('health.cooldowns_section')}</h2>
          {state.available && rows.length > 0 && (
            <span className={styles.pillWarn}>{t('health.cooldowns_count', { count: rows.length })}</span>
          )}
        </div>
      </header>

      {state.error && (
        <div className={styles.errorLine} role="alert">
          {t('health.section_error', { message: state.error })}
        </div>
      )}
      {state.available === null && !state.error && <p className={styles.loadingNote}>{t('health.loading')}</p>}
      {state.available && rows.length === 0 && <p className={styles.emptyNote}>{t('health.cooldowns_empty')}</p>}

      {rows.length > 0 && (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>{t('health.cooldowns_col_credential')}</th>
                <th>{t('health.cooldowns_col_scope')}</th>
                <th>{t('health.cooldowns_col_reason')}</th>
                <th className={styles.num}>{t('health.cooldowns_col_status')}</th>
                <th className={styles.num}>{t('health.cooldowns_col_remaining')}</th>
                <th aria-label={t('health.cooldowns_col_actions')} />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const authIndex = row.file.authIndex != null ? String(row.file.authIndex) : '';
                const clearing = clearingIndex === authIndex;
                return (
                  <tr key={row.key}>
                    <td>
                      <span className={styles.credName} title={showEmails ? row.file.name : undefined}>
                        {credentialName(row.file, showEmails)}
                      </span>
                    </td>
                    <td className={styles.mono}>
                      {row.record.scope === 'credential'
                        ? t('auth_files.cooldown_scope_credential')
                        : row.record.modelKey || t('health.cooldowns_scope_model')}
                    </td>
                    <td>{t(cooldownReasonKey(row.record.reason))}</td>
                    <td className={`${styles.num} ${styles.mono}`}>{row.record.httpStatus || '—'}</td>
                    <td className={styles.num} title={row.record.retryAt}>
                      {formatDuration(row.remainingSeconds * 1000)}
                    </td>
                    <td className={styles.actionCell}>
                      <button
                        type="button"
                        className={styles.button}
                        onClick={() => confirmClear(row)}
                        disabled={disableControls || !authIndex || clearingIndex !== null}
                        title={t('auth_files.cooldown_reset_hint')}
                      >
                        {clearing ? t('health.cooldowns_clearing') : t('auth_files.cooldown_reset_button')}
                      </button>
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
