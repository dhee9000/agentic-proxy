import type { SVGProps } from 'react';
import styles from './Brand.module.scss';

/** Product name: lowercase, hyphenated, never localised. */
export const BRAND_NAME = 'agentic-proxy';

/** Lucide "waypoints" in the primary colour: three nodes joined by a path. */
export function BrandMark({ size = 20, ...props }: { size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={styles.mark}
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      <circle cx="12" cy="4.5" r="2.5" />
      <path d="m10.2 6.3-3.9 3.9" />
      <circle cx="4.5" cy="12" r="2.5" />
      <path d="M7 12h10" />
      <circle cx="19.5" cy="12" r="2.5" />
      <path d="m13.8 17.7 3.9-3.9" />
      <circle cx="12" cy="19.5" r="2.5" />
    </svg>
  );
}

/** Wordmark in Bricolage Grotesque; the one typographic flourish in the product. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={[styles.wordmark, className].filter(Boolean).join(' ')}>{BRAND_NAME}</span>
  );
}

/** Mark beside the wordmark. `markSize` is 20 in the sidebar and 32 on the login page. */
export function Brand({ markSize = 20, className }: { markSize?: number; className?: string }) {
  return (
    <span className={[styles.brand, className].filter(Boolean).join(' ')} title={BRAND_NAME}>
      <BrandMark size={markSize} />
      <Wordmark />
    </span>
  );
}
