import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { FieldLabel } from '@/components/ui/FieldLabel';
import { ApiKeyStrengthMeter } from '@/features/config/components/blocks/ApiKeyStrengthMeter';
import { generateSecureApiKey } from '@/utils/apiKey';
import styles from '../ApiKeys.module.scss';

interface ApiKeyValueFieldProps {
  value: string;
  onChange: (value: string) => void;
  label: string;
  hint?: string;
  placeholder?: string;
  error?: string;
  disabled?: boolean;
  autoFocus?: boolean;
}

/**
 * The key input with its Generate button and strength meter. Used by the
 * Create Key dialog and by the Config editor so both validate and look alike.
 */
export function ApiKeyValueField({
  value,
  onChange,
  label,
  hint,
  placeholder,
  error,
  disabled,
  autoFocus,
}: ApiKeyValueFieldProps) {
  const { t } = useTranslation();
  const inputId = useId();
  const hintId = `${inputId}-hint`;
  const errorId = `${inputId}-error`;
  const describedBy = [error ? errorId : '', hint ? hintId : ''].filter(Boolean).join(' ') || undefined;

  return (
    <div className="form-group">
      <FieldLabel htmlFor={inputId} label={label} hint={hint} hintId={hintId} />
      <div className={styles.valueFieldRow}>
        <input
          id={inputId}
          className="input"
          placeholder={placeholder}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
          autoFocus={autoFocus}
          autoComplete="off"
          spellCheck={false}
          aria-describedby={describedBy}
          aria-invalid={Boolean(error)}
        />
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => onChange(generateSecureApiKey())}
          disabled={disabled}
        >
          {t('api_keys.generate')}
        </Button>
      </div>
      <ApiKeyStrengthMeter value={value} />
      {error ? (
        <div id={errorId} className="error-box">
          {error}
        </div>
      ) : null}
    </div>
  );
}
