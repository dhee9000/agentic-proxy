import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconChevronDown, IconX } from '@/components/ui/icons';
import { CopyButton } from '@/features/oauth/components/CopyButton';
import { buildClientSnippets, type ClientSnippetId } from '../snippets';
import styles from '../ApiKeys.module.scss';

const SNIPPET_LABEL_KEYS: Record<ClientSnippetId, string> = {
  claude_code: 'api_keys.snippet_claude_code',
  codex: 'api_keys.snippet_codex',
  openai: 'api_keys.snippet_openai',
};

interface UseWithPopoverProps {
  apiBase: string;
  apiKey: string;
  disabled?: boolean;
}

/**
 * "Use with" disclosure on a key row: copy-ready client configuration filled
 * with the hub address and this key. Closes on Escape or an outside click.
 */
export function UseWithPopover({ apiBase, apiKey, disabled }: UseWithPopoverProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<ClientSnippetId>('claude_code');
  const rootRef = useRef<HTMLDivElement | null>(null);
  const panelId = useId();
  const snippets = buildClientSnippets(apiBase, apiKey);
  const current = snippets.find((snippet) => snippet.id === active) ?? snippets[0];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div className={styles.popoverAnchor} ref={rootRef}>
      <button
        type="button"
        className={styles.actionButton}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((value) => !value)}
        disabled={disabled}
      >
        {t('api_keys.use_with')}
        <IconChevronDown size={14} aria-hidden="true" />
      </button>
      {open ? (
        <div id={panelId} className={styles.popover} role="dialog" aria-label={t('api_keys.use_with_title')}>
          <div className={styles.popoverHeader}>
            <h3>{t('api_keys.use_with_title')}</h3>
            <button
              type="button"
              className={styles.iconButton}
              onClick={() => setOpen(false)}
              aria-label={t('common.close')}
            >
              <IconX size={14} />
            </button>
          </div>
          <div className={styles.snippetTabs} role="tablist" aria-label={t('api_keys.use_with_title')}>
            {snippets.map((snippet) => (
              <button
                key={snippet.id}
                type="button"
                role="tab"
                aria-selected={snippet.id === current.id}
                className={snippet.id === current.id ? styles.snippetTabActive : styles.snippetTab}
                onClick={() => setActive(snippet.id)}
              >
                {t(SNIPPET_LABEL_KEYS[snippet.id])}
              </button>
            ))}
          </div>
          <div className={styles.snippetFile}>
            <span>
              {current.file ? (
                <>
                  {t('api_keys.snippet_file')} <code>{current.file}</code>
                </>
              ) : (
                t('api_keys.snippet_shell')
              )}
            </span>
            <CopyButton value={current.text} label={t('api_keys.copy_snippet')} showLabel />
          </div>
          <pre className={styles.snippet} tabIndex={0}>
            {current.text}
          </pre>
        </div>
      ) : null}
    </div>
  );
}
