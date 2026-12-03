# T3 Code hub contract

How T3 Code talks to a CLIProxyAPI hub. Derived from the T3 Code source
(`apps/server/src/usage/cliproxyApi.ts`, commit `e0661db`, 2026-12-03).
agentic-proxy must keep every endpoint below working, byte for byte, even
though upstream CLIProxyAPI marks `/v0/management` as deprecated.

## Transport

- Base URL: the hub URL the user pastes, with a trailing `/management.html`
  stripped. Every call is `<base>/v0/management/<path>`.
- Auth: `Authorization: Bearer <management.secret-key>`. Nothing else.
- Responses must be 2xx JSON. T3 applies a 15s timeout per call.
- Only the URL **origin** (scheme + host + port) is used to match a provider
  instance's custom endpoint (`ANTHROPIC_BASE_URL`, Codex `base_url`) to a
  hub, so threads show hub limits only when origins are identical.

## Endpoints

| Method | Path | Body / query | Purpose |
| --- | --- | --- | --- |
| GET | `v0/management/auth-files` | – | List accounts |
| GET | `v0/management/auth-files/models?name=<id>` | query `name` | Models routed per account (optional, 2s timeout, failure tolerated) |
| POST | `v0/management/api-call` | `{auth_index, method, url, header, data?}` | Proxy an upstream call with that account's token. `header.Authorization` is `"Bearer $TOKEN$"`, hub substitutes. `data` is a JSON **string**. |
| POST | `v0/management/reset-quota` | `{auth_index}` | Clear hub cooldown after a Codex credit redeem |

### Expected shapes

`auth-files`:

```ts
{ files: [{ id: string, auth_index: string, provider: string,
            email?: string, disabled?: boolean,
            id_token?: { chatgpt_account_id?, chatgpt_plan_type?, plan_type? } }] }
```

`auth-files/models`: `{ models: [{ id: string }] }`

`api-call`: `{ status_code: number, body: string }` (raw upstream body)

Providers T3 reads: `codex`, `claude`, `xai`. Everything else is skipped.
`disabled: true` accounts are skipped.

### Upstream URLs T3 sends through `api-call`

- Codex: `GET https://chatgpt.com/backend-api/wham/usage`,
  `GET .../wham/rate-limit-reset-credits`,
  `POST .../wham/rate-limit-reset-credits/consume`
  (headers: `OpenAI-Beta: codex-1`, `Originator: Codex Desktop`,
  `Chatgpt-Account-Id` when known).
- Claude: `GET https://api.anthropic.com/api/oauth/usage`
  (headers: `anthropic-beta: oauth-2025-04-20`, `User-Agent: claude-code/...`).
- Grok: `GET https://cli-chat-proxy.grok.com/v1/billing?format=credits`.

### Usage payloads T3 parses

Codex `wham/usage`:

```ts
{ plan_type?, rate_limit: { primary_window?: W, secondary_window?: W } | null }
W = { used_percent: number, reset_at?: epochSeconds|null, limit_window_seconds?: number }
```

Claude `oauth/usage`:

```ts
{ five_hour?: {utilization, resets_at}, seven_day?: {utilization, resets_at},
  limits?: [{ kind, percent?, resets_at?, scope?: { model?: { display_name } } }],
  extra_usage?: {...}, spend?: unknown }
```

`kind === "weekly_scoped"` entries become model-scoped 7-day windows
(this is the Opus/Fable bucket).

## Custom HTTP quota source

T3 also accepts any GET endpoint (optional bearer) returning:

```json
{ "version": 1, "accounts": [ { "id": "...", "label": "...",
    "providerInstanceId": "optional",
    "windows": [ { "id": "...", "kind": "session|weekly|monthly|other",
                   "label": "...", "usedPercent": 0-100,
                   "resetsAt": "ISO-8601" } ] } ] }
```

agentic-proxy will serve this from its quota store as a cheap bridge
(`GET /v8/management/quota/t3-source`) so T3 can show pooled numbers without
polling every account through `api-call`.

## Dedup identity

T3 dedups accounts across hubs and local logins by
`${driver}:${email.toLowerCase()}[:${workspaceId}]`, where `workspaceId` is
`id_token.chatgpt_account_id`. Keep `email` populated in auth-files entries.
