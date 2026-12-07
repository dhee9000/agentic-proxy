/** Access key for the Playground: kept in sessionStorage so it lives for this tab only. */

const ACCESS_KEY_STORAGE_KEY = 'playground.accessKey';

export const readStoredAccessKey = (): string => {
  if (typeof window === 'undefined') return '';
  try {
    return window.sessionStorage.getItem(ACCESS_KEY_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
};

export const writeStoredAccessKey = (value: string) => {
  if (typeof window === 'undefined') return;
  try {
    if (value) window.sessionStorage.setItem(ACCESS_KEY_STORAGE_KEY, value);
    else window.sessionStorage.removeItem(ACCESS_KEY_STORAGE_KEY);
  } catch {
    // ignore: storage may be unavailable in private windows
  }
};

/** Shows the first and last few characters so the owner can tell keys apart. */
export const maskAccessKey = (value: string): string => {
  const trimmed = value.trim();
  if (trimmed.length <= 8) return trimmed ? '••••' : '';
  return `${trimmed.slice(0, 4)}…${trimmed.slice(-4)}`;
};
