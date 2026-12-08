/**
 * Resolves the archive's api_key_hash (first 8 bytes of sha256, hex) to the
 * name the owner gave that key in Config. Keys come from the config list;
 * names live in this browser only, so an unnamed key falls back to its short
 * hash. Everything is best effort: a failed list just leaves hashes as-is.
 */

import { useCallback, useEffect, useState } from 'react';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { apiKeysApi } from '@/services/api/apiKeys';
import { useAuthStore } from '@/stores';
import { apiKeyNameFingerprint, readApiKeyNames } from '@/features/config/apiKeyNames';
import { keyLabel } from '@/features/requests/format';

/** Matches hashAPIKey in internal/agentic/clickhouse/row.go. */
export function archiveKeyHash(key: string): string {
  return bytesToHex(sha256(new TextEncoder().encode(key.trim()))).slice(0, 16);
}

export function buildKeyNameMap(apiBase: string, keys: string[]): Map<string, string> {
  const names = readApiKeyNames(apiBase);
  const out = new Map<string, string>();
  keys.forEach((key) => {
    if (!key.trim()) return;
    const name = names[apiKeyNameFingerprint(apiBase, key)];
    if (name) out.set(archiveKeyHash(key), name);
  });
  return out;
}

export function useKeyNames(connected: boolean): (hash: string) => string {
  const apiBase = useAuthStore((state) => state.apiBase);
  const [names, setNames] = useState<Map<string, string>>(() => new Map());

  useEffect(() => {
    if (!connected) return;
    let cancelled = false;
    apiKeysApi
      .list()
      .then((keys) => {
        if (!cancelled) setNames(buildKeyNameMap(apiBase, keys));
      })
      .catch(() => {
        if (!cancelled) setNames(new Map());
      });
    return () => {
      cancelled = true;
    };
  }, [connected, apiBase]);

  return useCallback((hash: string) => (hash ? names.get(hash) ?? keyLabel(hash) : '—'), [names]);
}
