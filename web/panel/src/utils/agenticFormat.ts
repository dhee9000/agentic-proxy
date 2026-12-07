/** Formatting helpers shared by the agentic-proxy pages (Hub Health, Requests, Routing). */

export function formatDuration(ms: number): string {
  if (ms <= 0) return '0m';
  const totalMinutes = Math.round(ms / 60000);
  if (totalMinutes === 0) return '<1m';
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

/** Short countdown with seconds: 45s, 3m 20s, 1h 05m. */
export function formatCountdown(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) return `${total}s`;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  return `${minutes}m ${String(rest).padStart(2, '0')}s`;
}

export function formatRelativePast(ms: number, nowMs: number): string {
  const delta = nowMs - ms;
  if (delta < 60000) return 'just now';
  return `${formatDuration(delta)} ago`;
}

/** Compact token counts: 1.2k, 3.4M, 5.6B. */
export function formatCompact(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs < 1000) return String(Math.round(value));
  if (abs < 1_000_000) return `${(value / 1000).toFixed(abs < 10_000 ? 1 : 0)}k`;
  if (abs < 1_000_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  return `${(value / 1_000_000_000).toFixed(2)}B`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 && unit > 0 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

export function formatPercent(ratio: number): string {
  if (!Number.isFinite(ratio)) return '—';
  return `${Math.round(ratio * 100)}%`;
}

export function formatDateTime(ms: number, locale?: string): string {
  return new Date(ms).toLocaleString(locale, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** Strips the scheme and path from a ClickHouse URL for the status card. */
export function hostOf(url?: string): string {
  if (!url) return '—';
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

/** Go's Duration.String() ("1h30m0s") made terser for display. */
export function tidyGoDuration(value?: string): string {
  if (!value) return '—';
  return value.replace(/(\d+h)(\d+m)0s$/, '$1 $2').replace(/0s$/, '').replace(/^-/, '-') || '0m';
}
