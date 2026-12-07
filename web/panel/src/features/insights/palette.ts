/**
 * Categorical series palette for the Insights charts: six validated hues
 * (CVD-safe adjacent pairs, light and dark steps). Hues are assigned in fixed
 * order to entities ranked by total tokens; anything past six folds into
 * "Other", which is drawn in a neutral.
 */

import type { BreakdownDimension } from '@/services/api/agenticRequests';

export const SERIES_LIGHT = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300'] as const;
export const SERIES_DARK = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#0ca30c'] as const;
export const OTHER_LIGHT = '#8a8f98';
export const OTHER_DARK = '#6f747c';
export const MAX_SERIES = 6;
export const OTHER_KEY = '__other__';

export function seriesColor(index: number, dark: boolean): string {
  if (index >= MAX_SERIES) return dark ? OTHER_DARK : OTHER_LIGHT;
  return dark ? SERIES_DARK[index] : SERIES_LIGHT[index];
}

/** Token composition slots, in a fixed order that matches the legend. */
export const TOKEN_KINDS = ['cache_read', 'cache_write', 'input', 'output', 'reasoning'] as const;
export type TokenKind = (typeof TOKEN_KINDS)[number];

/** Breakdown tabs in display order. */
export const BREAKDOWN_TABS: BreakdownDimension[] = ['model', 'client', 'key', 'provider'];
