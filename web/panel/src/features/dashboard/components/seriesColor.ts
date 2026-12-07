/** Categorical slot classes shared by the trend chart and the share list. */

import styles from './TokenTrendChart.module.scss';

export const SERIES_SLOTS = 7;

/** Slot class for a series by position; "other" is always the neutral slot. */
export function seriesClass(index: number, name: string): string {
  if (name === 'other') return styles.seriesOther;
  return styles[`series${(index % SERIES_SLOTS) + 1}`];
}
