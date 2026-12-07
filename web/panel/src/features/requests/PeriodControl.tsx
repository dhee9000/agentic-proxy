/**
 * Period selector shared by Requests and Insights: preset segment plus two
 * datetime-local inputs that appear for "custom".
 */

import { useTranslation } from 'react-i18next';
import type { PeriodPreset, PeriodSelection } from '@/services/api/agenticRequests';
import { PERIOD_PRESETS, isoToLocalInput, localInputToIso } from './period';
import styles from './Requests.module.scss';

interface PeriodControlProps {
  value: PeriodSelection;
  onChange: (next: PeriodSelection) => void;
  disabled?: boolean;
}

export function PeriodControl({ value, onChange, disabled }: PeriodControlProps) {
  const { t } = useTranslation();

  const pick = (preset: PeriodPreset) => {
    if (preset === 'custom') {
      const to = new Date();
      const from = new Date(to.getTime() - 24 * 60 * 60 * 1000);
      onChange({ preset, from: value.from ?? from.toISOString(), to: value.to ?? to.toISOString() });
      return;
    }
    onChange({ preset });
  };

  return (
    <div className={styles.periodControl}>
      <div className={styles.segment} role="group" aria-label={t('requests.period')}>
        {PERIOD_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            className={preset === value.preset ? styles.segmentActive : styles.segmentButton}
            onClick={() => pick(preset)}
            disabled={disabled}
            aria-pressed={preset === value.preset}
          >
            {t(`requests.period_${preset}`)}
          </button>
        ))}
      </div>
      {value.preset === 'custom' && (
        <div className={styles.customRange}>
          <input
            type="datetime-local"
            className={styles.dateInput}
            value={isoToLocalInput(value.from)}
            aria-label={t('requests.period_from')}
            onChange={(event) => onChange({ ...value, from: localInputToIso(event.target.value) })}
            disabled={disabled}
          />
          <span className={styles.rangeArrow} aria-hidden="true">
            →
          </span>
          <input
            type="datetime-local"
            className={styles.dateInput}
            value={isoToLocalInput(value.to)}
            aria-label={t('requests.period_to')}
            onChange={(event) => onChange({ ...value, to: localInputToIso(event.target.value) })}
            disabled={disabled}
          />
        </div>
      )}
    </div>
  );
}
