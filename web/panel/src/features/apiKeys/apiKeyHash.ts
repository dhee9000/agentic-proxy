import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

/**
 * The ClickHouse sink stores `api_key_hash` as the first 8 bytes of
 * sha256(key) in hex (internal/agentic/clickhouse/row.go, hashAPIKey). The
 * Requests page filters on that prefix, so the panel reproduces it here to
 * link a key to its traffic without ever sending the key itself.
 */
export function requestKeyHash(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (!trimmed) return '';
  return bytesToHex(sha256(new TextEncoder().encode(trimmed)).slice(0, 8));
}

export function requestsPathForKey(apiKey: string): string {
  const hash = requestKeyHash(apiKey);
  return hash ? `/requests?key=${encodeURIComponent(hash)}` : '/requests';
}
