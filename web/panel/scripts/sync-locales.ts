#!/usr/bin/env bun
/**
 * Keeps every locale on the key set of en.json.
 *
 *   bun scripts/sync-locales.ts          # rewrite locales: add missing keys
 *                                        # (English value), drop extra keys
 *   bun scripts/sync-locales.ts --check  # exit 1 and list drift, change nothing
 *
 * Keys are compared by i18next plural group: English `key_one`/`key_other`
 * matches a locale that carries `key_few`/`key_many` as well, or just a bare
 * `key` for a language with a single plural category. Existing translated
 * values are never touched. tests/syncLocales.test.ts runs the --check logic.
 */

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const LOCALES_DIR = join(import.meta.dir, '..', 'src', 'i18n', 'locales');
const SOURCE = 'en.json';
const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;

type Tree = { [key: string]: string | Tree };

export interface Drift {
  locale: string;
  missing: string[];
  extra: string[];
}

function isTree(value: unknown): value is Tree {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function baseKey(key: string): string {
  const suffix = key.match(PLURAL_SUFFIX)?.[1];
  return suffix ? key.slice(0, -suffix.length - 1) : key;
}

/** Plural bases that English spells with suffixes (`key_one`, `key_other`). */
function pluralBases(tree: Tree): Set<string> {
  const bases = new Set<string>();
  for (const [key, value] of Object.entries(tree)) {
    if (typeof value === 'string' && PLURAL_SUFFIX.test(key)) bases.add(baseKey(key));
  }
  return bases;
}

/**
 * Returns `target` with source-only keys appended (English value) and keys
 * absent from `source` dropped. Existing keys keep the locale's own order so
 * a sync touches as few lines as possible.
 */
export function syncTree(source: Tree, target: Tree, path: string, drift: Drift): Tree {
  const out: Tree = {};
  const plurals = pluralBases(source);
  const at = (key: string) => (path ? `${path}.${key}` : key);
  const localeHasPlural = (base: string) =>
    Object.keys(target).some((key) => typeof target[key] === 'string' && baseKey(key) === base);

  for (const [key, targetValue] of Object.entries(target)) {
    const sourceValue = source[key];
    if (sourceValue === undefined) {
      if (typeof targetValue === 'string' && plurals.has(baseKey(key))) {
        // Locale-specific plural category (or bare form) of an English plural group: keep it.
        out[key] = targetValue;
        continue;
      }
      drift.extra.push(at(key));
      continue;
    }
    if (isTree(sourceValue)) {
      if (!isTree(targetValue)) {
        drift.extra.push(at(key));
        continue; // re-added below as a missing section
      }
      out[key] = syncTree(sourceValue, targetValue, at(key), drift);
      continue;
    }
    if (typeof targetValue !== 'string') {
      drift.extra.push(at(key));
      continue; // re-added below as a missing leaf
    }
    out[key] = targetValue;
  }

  for (const [key, sourceValue] of Object.entries(source)) {
    if (key in out) continue;
    if (isTree(sourceValue)) {
      drift.missing.push(at(key));
      out[key] = syncTree(sourceValue, {}, at(key), { locale: drift.locale, missing: [], extra: [] });
      continue;
    }
    // A plural form the locale spells differently (bare key or other categories) is not missing.
    if (PLURAL_SUFFIX.test(key) && localeHasPlural(baseKey(key))) continue;
    drift.missing.push(at(key));
    out[key] = sourceValue;
  }
  return out;
}

export function syncLocales(dir: string, write: boolean): Drift[] {
  const source = JSON.parse(readFileSync(join(dir, SOURCE), 'utf8')) as Tree;
  const drifts: Drift[] = [];
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.json') && name !== SOURCE).sort()) {
    const target = JSON.parse(readFileSync(join(dir, file), 'utf8')) as Tree;
    const drift: Drift = { locale: file, missing: [], extra: [] };
    const synced = syncTree(source, target, '', drift);
    if (drift.missing.length || drift.extra.length) {
      drifts.push(drift);
      if (write) writeFileSync(join(dir, file), `${JSON.stringify(synced, null, 2)}\n`);
    }
  }
  return drifts;
}

if (import.meta.main) {
  const check = process.argv.includes('--check');
  const drifts = syncLocales(LOCALES_DIR, !check);
  for (const drift of drifts) {
    const verb = check ? 'drifts' : 'synced';
    console.log(`${drift.locale} ${verb}: ${drift.missing.length} missing, ${drift.extra.length} extra`);
    if (check) {
      drift.missing.forEach((key) => console.log(`  missing ${key}`));
      drift.extra.forEach((key) => console.log(`  extra   ${key}`));
    }
  }
  if (drifts.length === 0) console.log('all locales match en.json');
  if (check && drifts.length > 0) process.exit(1);
}
