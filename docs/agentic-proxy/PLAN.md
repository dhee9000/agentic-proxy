# agentic-proxy: feature plan

Fork of [router-for-me/CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)
(v8.1.13, Go 1.26) that replicates Theo Browne's private "Prox" hub, feature
complete. Companion docs:

- [theo-setup-notes.md](theo-setup-notes.md): what we are replicating.
- [t3code-hub-contract.md](t3code-hub-contract.md): endpoints T3 Code needs.
- `assets/theo-prox-quota-2026-10.png`: the dashboard we are rebuilding.

## Goals

1. One always-on residential hub pooling several Claude and Codex
   subscriptions behind a single Tailscale endpoint.
2. Routing that drains the account whose quota resets soonest, with strict
   per-thread account affinity so prompt caches survive.
3. A quota dashboard with history, projections and reset countdowns.
4. Every request and response logged to ClickHouse for auditing and as a
   dataset.
5. Full compatibility with T3 Code's hub integration and HTTP quota source.
6. Stay mergeable with upstream. Prefer new packages and hook points over
   editing upstream internals.

## Repo layout decisions

- `main` is our branch. `upstream` remote points at router-for-me. Sync with
  `git merge upstream/main` on a cadence; keep fork-only code in new packages
  so merges stay small.
- New Go code lives under `internal/agentic/...` (quota store, poller,
  selector, ClickHouse sink) and is wired in from `sdk/cliproxy` and
  `internal/api` with minimal edits.
- New management endpoints go under `/v8/management/agentic/...`. The
  deprecated `/v0/management` tree stays untouched because T3 Code depends on
  it (see contract doc). Guard it with a test so an upstream merge cannot
  silently remove it.
- Build with `CGO_ENABLED=0`. No cgo dependencies (rules out sqlite via
  mattn; use pure-Go storage).
- Follow AGENTS.md: moego json/ojson/base64/regexp only, no `log.Fatal`, no
  wall-clock sleeps in tests, `gofmt`, `go build ./cmd/server` after every
  change.
- The dashboard is a fork of
  [Cli-Proxy-API-Management-Center](https://github.com/router-for-me/Cli-Proxy-API-Management-Center)
  (React + Vite + TS, zustand, react-router, i18next, no chart lib yet) built
  to a single `management.html`. Proposed repo: `dhee9000/agentic-proxy-panel`.
  The proxy already supports `management.panel-github-repository`, so the
  backend needs no change to serve it. Alternative if we want one repo:
  `go:embed` the built panel and add a `/management.html` override.

## Upstream facts that shape the design

Findings from reading the codebase (paths are current as of v8.1.13):

- **Selector interface**: `sdk/cliproxy/auth/conductor.go:131`
  `Pick(ctx, provider, model, opts, auths) (*Auth, error)`. Built-ins
  (round-robin, weighted, fill-first) run on a fast-path scheduler in
  `scheduler.go`; any other selector goes through `pickNextLegacy`
  (`conductor_selection.go:2563`). `SessionAffinitySelector` wraps the base
  selector (`selector.go:1423`) and is built in
  `sdk/cliproxy/service_config.go:126`. Strategy name validation is in
  `internal/api/handlers/management/config_basic.go:321`.
- **Quota signals already exist in memory**: `Auth.Quota.Signals`
  (`types.go:356`) holds raw `anthropic-ratelimit-unified-*` and `x-codex-*`
  headers captured by `quota_signals.go` on every response. Claude windows
  (`5h`, `7d`, `7d_<family>`) are parsed in `selector.go:417-800` but only
  used for cooldowns, never for ordering. Nothing is persisted across
  restarts except cooldowns (`.cds` files when `save-cooldown-status`).
- **Auth files** carry no usage fields. Synthesizer reads `disabled`,
  `priority`, `weight`, `note`, `websockets`, `request_retry`, etc.
  (`internal/watcher/synthesizer/file.go`).
- **Request logging seam**: `api.WithRequestLoggerFactory` (`server_options.go`)
  swaps the `logging.RequestLogger` used by `RequestLoggingMiddleware`
  (`internal/api/middleware/request_logging.go`). Streaming bodies are
  reassembled there. Upstream-side capture hooks are in
  `internal/runtime/executor/helps/logging_helpers.go` including WebSocket.
  Token usage records flow through `sdk/cliproxy/usage` (`Record`,
  `RegisterPlugin`), and `Manager.AddHook` gives `OnResult`.
- **Management panel** is downloaded at runtime from GitHub releases of
  `management.panel-github-repository` into `MANAGEMENT_STATIC_PATH`
  (`internal/managementasset/updater.go`). No web assets are embedded.
- **Codex WebSocket** upstream path exists (`codex_websockets_executor.go`),
  used only when the client connects over WS and the auth file has
  `websockets: true`. Scheduler prefers WS-capable auths for WS clients.
- **Session identity** order: `X-Claude-Code-Session-Id`, Claude
  `metadata.user_id`, `Session-Id`, `X-Session-ID`, `prompt_cache_key`, then
  longest-common-prefix and content-hash fallbacks (`selector.go:3700`).

## Epics

### E1. Hub baseline and ops (docs + scripts, no Go)

Replicate the operational playbook so a fresh box can be provisioned by an
agent from a spec.

- `ops/` directory: `config.hub.example.yaml` (Theo's v8 layout with our
  additions), `systemd/agentic-proxy.service` (user unit, `Restart=always`),
  `scripts/preflight.sh` (residential IP check via ipinfo, sleep targets,
  linger, port 8317 free), `scripts/tailscale-serve.sh`,
  `scripts/login-claude.sh` / `login-codex.sh` wrappers with the SSH tunnel
  reminder, `clients/claude-settings.json` and `clients/codex-config.toml`
  templates, macOS `/etc/resolver` note.
- `ops/FLEET.md`: machine spec in the style of his fleet repo so a T3 Code
  agent can provision a new client (install CLIs, join tailnet, write client
  configs pointing at the hub, parallel `CLAUDE_CONFIG_DIR` install).
- Dockerfile variant with `CGO_ENABLED=0` for the NAS if wanted.

### E2. Quota store and poller (Go, foundation for E3 and E4)

Everything else needs reliable per-account window state with history.

- Package `internal/agentic/quota`:
  - `Window{Provider, AuthID, ID (five_hour|seven_day|seven_day_<model>|primary|secondary|...), Kind (session|weekly|monthly|other), UsedPercent, ResetsAt, WindowSeconds, ObservedAt, Source (header|poll)}`.
  - `Store` interface: `Upsert(sample)`, `Latest(authID)`, `History(authID, windowID, from, to)`, `PoolSeries(provider, from, to, step)`.
  - Pure-Go persistent backend. Candidates: `go.etcd.io/bbolt` (simple
    KV, append samples keyed by `auth/window/ts`) or `modernc.org/sqlite`
    (SQL, cgo-free, heavier). Recommend bbolt plus periodic compaction;
    one sample per account per poll at 1 to 5 minute cadence is tiny.
  - Retention config, default 90 days.
- Two feeds into the store:
  1. **Passive**: a `Manager.AddHook` `OnResult` observer that reads
     `Auth.Quota.Signals` after each response and upserts windows. This is
     free and keeps numbers fresh on busy accounts.
  2. **Active poller**: per auth, every N minutes (jittered), call the same
     upstream usage endpoints the panel and T3 use through the existing
     `api-call` machinery (Claude `api/oauth/usage`, Codex `wham/usage`,
     Codex `rate-limit-reset-credits`). Honors `disabled`, backs off on 401
     and triggers the existing refresh path. Polling idle accounts is what
     makes "days remaining" accurate before they are touched.
- Config under `routing.quota` (poll interval, retention, enable flags) in
  `config_types.go`, with hot reload through the existing watcher path.
- Management API under `/v8/management/agentic/quota`:
  - `GET accounts`: latest windows per account plus nickname, plan, email,
    last polled, credits (Codex), disabled flag.
  - `GET pool?provider=&from=&to=&step=`: pooled remaining percent time
    series, refill events, burn rate (1h/3h/6h), projection (linear from
    burn rate plus scheduled refills), pool-empty and first-empty estimates,
    next reset.
  - `POST refresh` (all or one account).
  - `GET t3-source`: the T3 HTTP quota source JSON (version 1).
  - `PATCH accounts/:id` nickname (stored as `note` in the auth file, which
    the synthesizer already reads).

### E3. Soonest-reset-first routing (Go)

- New strategy name `soonest-reset-first` accepted by config validation and
  `newRoutingSelectorWithExisting`; still wrapped by `SessionAffinitySelector`
  so existing threads stay pinned and only *new* sessions follow the policy.
- Selector in `internal/agentic/routing` implementing `auth.Selector`
  (legacy path is fine; traffic is single-user scale). Policy:
  1. Filter to available auths at the top priority tier (upstream already
     does this before `Pick`).
  2. For each auth, read the governing window from the quota store: the
     window with the *earliest* `ResetsAt` among windows that still have
     headroom. Claude: min of 5h and 7d (and 7d model-scoped for the
     requested model family). Codex: min of primary and secondary.
  3. Prefer auths whose governing window resets soonest. Tie-break by lower
     remaining percent (drain the emptier one first), then auth ID for
     determinism.
  4. Exclude auths whose relevant window is at or above a configurable
     ceiling (default 95%) unless nothing else is left; exhausted accounts
     already get cooled down by upstream.
  5. Accounts with no observations yet sort last (unknown reset) until the
     poller fills them in.
- Codex nuance: a Codex reset moves the weekly timer to now+7d, so the
  "soonest" ordering naturally rotates after each reset. Claude keeps the
  original timestamp, so a refill does not reorder. No special casing needed
  beyond trusting `ResetsAt` from the store.
- Expose `GET /v8/management/agentic/routing/plan?provider=&model=` returning
  the ordered candidate list with reasons, for the dashboard and debugging.
- Metric: per session, cache read and cache write tokens from usage records,
  so affinity regressions are visible (Theo's audit).
- Tests with a mock clock and synthetic window sets.

### E4. Quota dashboard (TypeScript, separate panel repo)

Fork the Management Center and rebuild `src/features/quota` to match the
screenshot. Keep the rest of the panel as is so upstream panel merges stay
cheap.

- Data: switch the quota page from per-account `api-call` fan-out
  (`useQuotaBatchLoader.ts`) to `GET /v8/management/agentic/quota/accounts`
  and `.../pool`. Keep the old loader as a fallback when the agentic
  endpoints 404 (stock backend).
- Layout per screenshot: header with credential counts, "Show emails" mask
  toggle, "Refresh all credentials"; provider filter pills with counts;
  toolbar (Remaining / Drain rate / Burn rate, 1h/3h/6h lookback, Future
  usage dropdown, Accounts overlay toggle, date range with Today); one hero
  card per provider: big pooled percent "of N00%", KPI strip (Pool empty,
  First empty, Next reset, Burn last 3h), area/line chart with recorded
  solid line, projected dashed line, "Now" divider, refill annotations and
  tooltips; collapsible per-account cards below (nicknames, last polled,
  percent left, reset countdown); Codex table (plan badge, 7-day limit,
  credits, resets with "Use reset"); xAI/Kimi/Meta on-demand cards.
- Chart library: the panel has none. Recommend uPlot (small, fast, canvas)
  or a hand-rolled SVG chart; avoid pulling in recharts for one view.
- Dark theme matches the existing panel theme tokens; coral for Claude,
  blue for Codex.
- Build and release: GitHub Action that builds `management.html` and
  publishes a release so the proxy's auto-updater pulls it via
  `management.panel-github-repository: dhee9000/agentic-proxy-panel`.

### E5. ClickHouse request and response logging (Go)

- Package `internal/agentic/clickhouse`: a `logging.RequestLogger`
  implementation installed through `api.WithRequestLoggerFactory`, plus a
  `usage.Plugin` for token accounting and a `Manager` hook for routing
  outcomes. Uses ClickHouse HTTP interface with batched `INSERT ... FORMAT
  JSONEachRow` (no cgo, no native driver needed), gzip on the wire, async
  bounded queue, drop-with-counter on backpressure so the proxy never blocks.
- Tables (ZSTD codecs, partition by month, TTL configurable):
  - `requests`: ts, request_id, session_id, api_key_hash, client (claude
    code / codex / other from UA), provider, model, auth_id, auth_email,
    transport (http/ws), status, latency_ms, ttft_ms, retries, error,
    input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
    reasoning_tokens, request_headers (redacted), request_body,
    response_body (reassembled from stream), response_headers,
    quota_signals snapshot.
  - `quota_samples`: mirror of the quota store for long-range analysis.
  - `routing_decisions`: ts, session_id, provider, model, chosen auth,
    reason, candidates.
- Redaction: strip `Authorization`, cookies, and the access key; keep bodies
  whole (that is the point) but gate with `observability.clickhouse.bodies: true`.
- Config under `observability.clickhouse` (dsn, database, batch size, flush
  interval, bodies on/off, retention days). Schema bootstrap on start
  (`CREATE TABLE IF NOT EXISTS`), versioned migrations in `migrations/`.
- `skills/cliproxy-data/`: a Claude Code and T3 Code skill with canned
  queries (tokens by category stacked bar, failure audit by tool call,
  cache hit ratio per session, cost-equivalent estimate) so the archive is
  queryable from chat like Theo's.

### E6. Affinity and WebSocket verification (Go, small)

- Document and default `session-affinity: true`, `session-affinity-ttl: 1h`,
  and `websockets: true` on Codex auth files in the hub config template.
- Add `GET /v8/management/agentic/sessions`: live affinity table (session
  id prefix, auth, age, request count, cache read/write totals) built from
  `Manager.LookupSessionAffinity` plus usage records.
- Integration test: two sequential requests with the same
  `X-Claude-Code-Session-Id` land on the same auth under
  soonest-reset-first, and a new session can land elsewhere.
- Verify Codex WS end to end against a real account; record latency delta
  in the docs.

### E7. T3 Code compatibility (Go, small, do early)

- Regression test hitting `/v0/management/auth-files`, `/auth-files/models`,
  `/api-call` with `$TOKEN$` substitution, and `/reset-quota` with the exact
  shapes T3 validates.
- Serve `GET /v8/management/agentic/quota/t3-source` so T3's "Add HTTP
  source" works and threads bound to a `providerInstanceId` show pooled
  windows.
- Keep `email` in auth-file entries populated for T3 dedup.

### E8. Branding and docs

- README section for agentic-proxy with links to this folder; keep upstream
  README intact below it. Binary name stays `cli-proxy-api` for installer
  compatibility unless we decide otherwise.
- `AGENTS.md` addendum describing the `internal/agentic` packages and the
  rule to leave `/v0/management` alone.

## Phasing

| Phase | Epics | Outcome |
| --- | --- | --- |
| 0 | E1, E7 | Hub running on the home box, clients wired, T3 Code sees pooled limits through the stock endpoints. Nothing forked yet needs to be in production. |
| 1 | E2 | Quota store and poller live; `t3-source` endpoint; data accumulating for charts. |
| 2 | E3, E6 | Soonest-reset-first in production with affinity audit endpoint. |
| 3 | E4 | Panel fork released; dashboard matches screenshot. |
| 4 | E5 | ClickHouse sink on the NAS; `cliproxy-data` skill. |

Phase 0 can start today. Phases 1 and 2 are the core Go work. Phase 3 and 4
are independent of each other and could run in parallel threads.

## Open questions

1. Where does ClickHouse run (NAS, the hub box itself, Docker)? Affects DSN
   defaults and whether we ship a compose file.
2. Panel as a second repo (`agentic-proxy-panel`) or embedded in this one?
   Second repo is recommended above; it mirrors how upstream ships it.
3. Which providers matter beyond Claude and Codex? Theo also pools xAI, Kimi
   and Meta Muse. The quota store should be provider-agnostic but the poller
   and dashboard will only be built for what you use.
4. Which machine is the hub, and is it Linux? The ops scripts assume
   systemd user units; macOS would use `brew services`.
5. Chart library preference for the panel (uPlot vs hand-rolled SVG).
