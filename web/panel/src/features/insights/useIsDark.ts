/** Tracks the active theme so chart colours use the dark-surface steps. */

import { useEffect, useState } from 'react';

function readIsDark(): boolean {
  if (typeof document === 'undefined') return false;
  const root = document.documentElement;
  // The theme store sets data-theme to "dark" or "white"; absent means system.
  const attr = root.getAttribute('data-theme');
  if (attr) return /dark/i.test(attr);
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches;
}

export function useIsDark(): boolean {
  const [dark, setDark] = useState<boolean>(readIsDark);
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const update = () => setDark(readIsDark());
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    media?.addEventListener?.('change', update);
    return () => {
      observer.disconnect();
      media?.removeEventListener?.('change', update);
    };
  }, []);
  return dark;
}
