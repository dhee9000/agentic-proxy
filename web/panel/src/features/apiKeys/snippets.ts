import { normalizeApiBase } from '@/utils/connection';

export type ClientSnippetId = 'claude_code' | 'codex' | 'openai';

export interface ClientSnippet {
  id: ClientSnippetId;
  /** File the snippet belongs in, shown as a hint; empty for shell exports. */
  file: string;
  /** Hint for syntax: json, toml or shell. */
  language: 'json' | 'toml' | 'shell';
  text: string;
}

/** The address clients call: the management apiBase without its `/v8/management` suffix. */
export function hubOrigin(apiBase: string): string {
  return normalizeApiBase(apiBase);
}

/**
 * Copy-ready client configuration for one access key. Mirrors the wiring in
 * docs/agentic-proxy/theo-setup-notes.md so the panel and the docs agree.
 */
export function buildClientSnippets(apiBase: string, apiKey: string): ClientSnippet[] {
  const origin = hubOrigin(apiBase) || 'http://localhost:8317';
  const key = apiKey.trim();
  return [
    {
      id: 'claude_code',
      file: '~/.claude/settings.json',
      language: 'json',
      text: JSON.stringify(
        { env: { ANTHROPIC_BASE_URL: origin, ANTHROPIC_AUTH_TOKEN: key } },
        null,
        2
      ),
    },
    {
      id: 'codex',
      file: '~/.codex/config.toml',
      language: 'toml',
      text: [
        'model_provider = "agentic-proxy"',
        '',
        '[model_providers.agentic-proxy]',
        'name = "agentic-proxy"',
        `base_url = "${origin}/v1"`,
        'wire_api = "responses"',
        'requires_openai_auth = false',
        'supports_websockets = true',
        `experimental_bearer_token = "${key}"`,
      ].join('\n'),
    },
    {
      id: 'openai',
      file: '',
      language: 'shell',
      text: [`export OPENAI_BASE_URL="${origin}/v1"`, `export OPENAI_API_KEY="${key}"`].join('\n'),
    },
  ];
}
