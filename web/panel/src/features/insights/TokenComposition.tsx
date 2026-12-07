/**
 * Token breakdown as one horizontal composition bar (cache read, cache write,
 * net input, output, reasoning) with a legend carrying values and shares.
 */

import { useTranslation } from 'react-i18next';
import type { AgenticInsightsTotals } from '@/services/api/agenticRequests';
import { formatCompact, formatPercent } from '@/features/requests/format';
import { TOKEN_KINDS, seriesColor, type TokenKind } from './palette';
import { useIsDark } from './useIsDark';
import styles from './Insights.module.scss';

interface TokenCompositionProps {
  totals: AgenticInsightsTotals;
}

function valueOf(totals: AgenticInsightsTotals, kind: TokenKind): number {
  switch (kind) {
    case 'cache_read':
      return totals.cache_read_tokens;
    case 'cache_write':
      return totals.cache_write_tokens;
    case 'input':
      return totals.input_tokens;
    case 'output':
      return totals.output_tokens;
    case 'reasoning':
      return totals.reasoning_tokens;
  }
}

export function TokenComposition({ totals }: TokenCompositionProps) {
  const { t } = useTranslation();
  const dark = useIsDark();
  const parts = TOKEN_KINDS.map((kind, index) => ({ kind, value: valueOf(totals, kind), color: seriesColor(index, dark) }));
  const sum = parts.reduce((acc, part) => acc + part.value, 0);

  return (
    <div className={styles.composition}>
      <div className={styles.compositionBar} role="img" aria-label={t('insights.composition_title')}>
        {sum === 0 ? (
          <span className={styles.compositionEmpty} />
        ) : (
          parts
            .filter((part) => part.value > 0)
            .map((part) => (
              <span
                key={part.kind}
                style={{ flexGrow: part.value, background: part.color }}
                title={`${t(`insights.kind_${part.kind}`)} · ${formatCompact(part.value)}`}
              />
            ))
        )}
      </div>
      <ul className={styles.compositionLegend}>
        {parts.map((part) => (
          <li key={part.kind}>
            <i style={{ background: part.color }} />
            <span className={styles.legendLabel}>{t(`insights.kind_${part.kind}`)}</span>
            <b>{formatCompact(part.value)}</b>
            <span className={styles.legendShare}>{sum > 0 ? formatPercent(part.value / sum) : '—'}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
