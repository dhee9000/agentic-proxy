/**
 * Persisted "Show emails" privacy preference shared by the Quota, Requests,
 * Routing and Hub Health pages (agentic-proxy). Stored in localStorage; defaults on.
 */

import { useCallback, useState } from 'react';

export const SHOW_EMAILS_KEY = 'agentic.quota.showEmails';

export function readShowEmails(): boolean {
  try {
    return localStorage.getItem(SHOW_EMAILS_KEY) !== '0';
  } catch {
    return true;
  }
}

export function useShowEmails(): [boolean, () => void] {
  const [showEmails, setShowEmails] = useState<boolean>(readShowEmails);
  const toggle = useCallback(() => {
    setShowEmails((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SHOW_EMAILS_KEY, next ? '1' : '0');
      } catch {
        /* ignore storage failures */
      }
      return next;
    });
  }, []);
  return [showEmails, toggle];
}
