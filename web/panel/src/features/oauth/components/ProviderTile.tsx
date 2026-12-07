import { useId, useState, type CSSProperties, type ReactNode } from 'react';
import { IconPlus } from '@/components/ui/icons';
import type { ProviderFlowState } from '../hooks/useOAuthFlows';
import { BrandGlyph } from './BrandGlyph';
import styles from './ProviderTile.module.scss';

/** First-screen cascade: starts after the header (140ms), 30ms steps, capped at 360ms. */
const TILE_BASE_DELAY_MS = 140;
const TILE_STAGGER_MS = 30;
const TILE_MAX_DELAY_MS = 360;

export interface ProviderTileProps {
  label: string;
  caption: string;
  icon: string;
  index: number;
  status?: ProviderFlowState['status'];
  statusLabel?: string;
  onOpen: () => void;
  /** Optional "How to Connect" disclosure rendered under the tile row. */
  guide?: ReactNode;
}

/**
 * Provider tile: the whole block is clickable (stretched button); clicking starts the login
 * and opens the authorization dialog. The caption describes the login method and switches to
 * live status while a login runs, so background progress is visible with the dialog closed.
 */
export function ProviderTile({
  label,
  caption,
  icon,
  index,
  status,
  statusLabel,
  onOpen,
  guide,
}: ProviderTileProps) {
  const captionId = useId();
  // Capture the delay on mount: later re-renders (status polling) do not replay the entrance.
  const [enterDelay] = useState(
    () => `${Math.min(TILE_BASE_DELAY_MS + index * TILE_STAGGER_MS, TILE_MAX_DELAY_MS)}ms`
  );

  return (
    <div
      className={styles.tile}
      data-status={status ?? 'idle'}
      style={{ '--tile-delay': enterDelay } as CSSProperties}
    >
      <span className={styles.glyph}>
        <BrandGlyph src={icon} size={20} className={styles.glyphImage} />
      </span>
      <span className={styles.text}>
        <button
          type="button"
          className={styles.main}
          onClick={onOpen}
          aria-haspopup="dialog"
          aria-describedby={captionId}
        >
          {label}
        </button>
        <span className={styles.caption} id={captionId}>
          {status && statusLabel ? (
            <span className={styles.status}>
              <span className={styles.statusDot} aria-hidden="true" />
              {statusLabel}
            </span>
          ) : (
            <span className={styles.captionText}>{caption}</span>
          )}
        </span>
      </span>
      <span className={styles.trail} aria-hidden="true">
        <IconPlus size={15} />
      </span>
      {guide ? <div className={styles.guide}>{guide}</div> : null}
    </div>
  );
}
