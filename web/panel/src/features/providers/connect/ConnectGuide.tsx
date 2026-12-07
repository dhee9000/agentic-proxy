import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconChevronDown, IconExternalLink } from '@/components/ui/icons';
import { CopyButton } from '@/features/oauth/components/CopyButton';
import { CONNECT_GUIDES, connectCommand, type ConnectGuideId } from './connectGuides';
import styles from './ConnectGuide.module.scss';

export interface ConnectGuideAction {
  label: string;
  onClick: () => void;
  /** Set when the action opens a dialog. */
  opensDialog?: boolean;
}

interface ConnectGuideProps {
  id: ConnectGuideId;
  /** Optional in-product action shown with the links, e.g. the Vertex JSON upload. */
  action?: ConnectGuideAction;
  className?: string;
}

/**
 * Compact "How to Connect" disclosure: two to four short steps, the hub command to copy,
 * and deep links to the exact console page. Collapsed by default; nothing animates in.
 */
export function ConnectGuide({ id, action, className }: ConnectGuideProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const guide = CONNECT_GUIDES[id];
  const command = connectCommand(guide);
  const steps = Array.from({ length: guide.steps }, (_, index) =>
    t(`connect.guides.${id}.step_${index + 1}`)
  );

  return (
    <div className={[styles.root, className].filter(Boolean).join(' ')}>
      <button
        type="button"
        className={styles.toggle}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        {t('connect.how_to_connect')}
        <IconChevronDown size={14} className={styles.chevron} aria-hidden="true" />
      </button>
      {open ? (
        <div id={panelId} className={styles.panel}>
          <ol className={styles.steps}>
            {steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          {command ? (
            <div className={styles.command}>
              <span className={styles.commandLabel}>{t('connect.run_on_hub')}</span>
              <code className={styles.commandText}>{command}</code>
              <CopyButton value={command} label={t('connect.copy_command')} />
            </div>
          ) : null}
          {guide.links.length > 0 || action ? (
            <div className={styles.links}>
              {action ? (
                <button
                  type="button"
                  className={styles.action}
                  onClick={action.onClick}
                  aria-haspopup={action.opensDialog ? 'dialog' : undefined}
                >
                  {action.label}
                </button>
              ) : null}
              {guide.links.map((link) => (
                <a
                  key={link.key}
                  className={styles.link}
                  href={link.href}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t(`connect.links.${link.key}`)}
                  <IconExternalLink size={12} aria-hidden="true" />
                </a>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
