/**
 * Every locale must carry exactly en.json's key set (plural groups aside).
 * `bun scripts/sync-locales.ts` fixes drift; this test keeps it from
 * landing. Also pins the sync rules themselves on small trees.
 */

import { describe, expect, test } from 'bun:test';
import { LOCALES_DIR, syncLocales, syncTree, type Drift } from '../scripts/sync-locales';

const drift = (): Drift => ({ locale: 'x', missing: [], extra: [] });

describe('sync-locales', () => {
  test('every locale matches en.json', () => {
    const drifts = syncLocales(LOCALES_DIR, false);
    const report = drifts
      .map((d) => `${d.locale}: missing ${d.missing.join(', ')} | extra ${d.extra.join(', ')}`)
      .join('\n');
    expect(report).toBe('');
  });

  test('adds missing keys with the English value and drops extra keys, keeping locale order', () => {
    const d = drift();
    const out = syncTree(
      { a: { x: 'X', y: 'Y' }, b: 'B' },
      { b: 'Б', a: { y: 'Ы', stale: 'old' }, gone: 'G' },
      '',
      d
    );
    expect(out).toEqual({ b: 'Б', a: { y: 'Ы', x: 'X' } });
    expect(Object.keys(out)).toEqual(['b', 'a']);
    expect(d.missing).toEqual(['a.x']);
    expect(d.extra.sort()).toEqual(['a.stale', 'gone']);
  });

  test('plural groups: locale categories and bare forms are not drift', () => {
    const d = drift();
    const out = syncTree(
      { n_one: '{{count}} item', n_other: '{{count}} items' },
      { n: '{{count}} 个', m_few: 'x' },
      '',
      d
    );
    expect(out).toEqual({ n: '{{count}} 个' });
    expect(d.missing).toEqual([]);
    expect(d.extra).toEqual(['m_few']);

    const ru = drift();
    const outRu = syncTree(
      { n_one: 'a', n_other: 'b' },
      { n_one: 'а', n_few: 'б', n_many: 'в', n_other: 'г' },
      '',
      ru
    );
    expect(Object.keys(outRu)).toEqual(['n_one', 'n_few', 'n_many', 'n_other']);
    expect(ru.missing).toEqual([]);
    expect(ru.extra).toEqual([]);
  });
});
