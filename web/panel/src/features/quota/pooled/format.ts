/** Shared formatting for the pooled quota dashboard. */

export function formatInstant(ms: number, locale?: string): string {
  return new Date(ms).toLocaleString(locale, {
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}
