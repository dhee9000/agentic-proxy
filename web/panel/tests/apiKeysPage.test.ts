/**
 * API Keys page helpers (agentic-proxy): the key hash must match the hub's
 * ClickHouse `api_key_hash`, snippets must carry the hub origin and the key,
 * and the shared validation must keep the Config editor's rules.
 */

import { describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { requestKeyHash, requestsPathForKey } from '@/features/apiKeys/apiKeyHash';
import { validateApiKeyInput } from '@/features/apiKeys/apiKeyForm';
import { buildClientSnippets, hubOrigin } from '@/features/apiKeys/snippets';
import { ApiKeyValueField } from '@/features/apiKeys/components/ApiKeyValueField';
import '@/i18n';

describe('requestKeyHash', () => {
  test('matches hashAPIKey in internal/agentic/clickhouse/row.go (first 8 bytes of sha256, hex)', () => {
    // sha256("abc") = ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad
    expect(requestKeyHash('abc')).toBe('ba7816bf8f01cfea');
    expect(requestKeyHash('  abc ')).toBe('ba7816bf8f01cfea');
    expect(requestKeyHash('')).toBe('');
  });

  test('links to the Requests page filtered by the hash prefix', () => {
    expect(requestsPathForKey('abc')).toBe('/requests?key=ba7816bf8f01cfea');
    expect(requestsPathForKey('')).toBe('/requests');
  });
});

describe('buildClientSnippets', () => {
  test('uses the hub origin without the management suffix', () => {
    expect(hubOrigin('https://hub.example:8317/v8/management')).toBe('https://hub.example:8317');
    const snippets = buildClientSnippets('https://hub.example:8317/v8/management', 'sk-test');
    const byId = Object.fromEntries(snippets.map((snippet) => [snippet.id, snippet.text]));
    expect(JSON.parse(byId.claude_code)).toEqual({
      env: { ANTHROPIC_BASE_URL: 'https://hub.example:8317', ANTHROPIC_AUTH_TOKEN: 'sk-test' },
    });
    expect(byId.codex).toContain('base_url = "https://hub.example:8317/v1"');
    expect(byId.codex).toContain('experimental_bearer_token = "sk-test"');
    expect(byId.codex).toContain('wire_api = "responses"');
    expect(byId.openai).toContain('OPENAI_BASE_URL="https://hub.example:8317/v1"');
    expect(byId.openai).toContain('OPENAI_API_KEY="sk-test"');
  });

  test('falls back to localhost when there is no apiBase yet', () => {
    const [claude] = buildClientSnippets('', 'k');
    expect(claude.text).toContain('http://localhost:8317');
  });
});

describe('validateApiKeyInput', () => {
  test('rejects empty, non-ASCII and duplicate keys in that order', () => {
    expect(validateApiKeyInput('   ')).toBe('empty');
    expect(validateApiKeyInput('sk-é')).toBe('invalid');
    expect(validateApiKeyInput('sk-a', ['sk-a'])).toBe('duplicate');
    expect(validateApiKeyInput(' sk-a ', ['sk-b'])).toBeNull();
  });
});

describe('ApiKeyValueField', () => {
  test('wires the error and hint into aria-describedby and marks the input invalid', () => {
    const markup = renderToStaticMarkup(
      createElement(ApiKeyValueField, {
        value: 'sk-x',
        onChange: () => undefined,
        label: 'Key',
        hint: 'A hint',
        error: 'Bad key',
      })
    );
    expect(markup).toContain('aria-invalid="true"');
    expect(markup).toContain('Bad key');
    expect(markup).toMatch(/aria-describedby="[^"]*-error [^"]*-hint"/);
    expect(markup).toContain('role="progressbar"');
  });
});
