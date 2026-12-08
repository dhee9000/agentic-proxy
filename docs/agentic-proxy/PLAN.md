# agentic-proxy: feature plan

Fork of [router-for-me/CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)
(v8.1.13, Go 1.26) that replicates Theo Browne's private "Prox" hub, feature
complete. Companion docs:

- [theo-setup-notes.md](theo-setup-notes.md): what we are replicating.
- [t3code-hub-contract.md](t3code-hub-contract.md): endpoints T3 Code needs.
- `assets/theo-prox-quota-2026-10.png`: the dashboard we are rebuilding.

## Status (2026-12-05)

| Epic | State |
| --- | --- |
| E7 T3 compat tests | done (`t3code_compat_test.go`) |
| E9/E10 panel overhaul | done 2026-12-07: Observability -> Hub Health, Requests/Insights over ClickHouse, Playground, hybrid Dashboard, whitelabel, design pass. Costs page and cost column done 2026-12-08; Kimi quota still open. 2026-12-08: Live page (`web/panel/src/features/live`, flow graph client -> model -> account with pulses) over the SSE stream `GET /v8/management/agentic/events` (`internal/agentic/events`, end events only). |
| E1 ops templates | done (`ops/`) |
| E2 quota store + poller | done (`internal/agentic/quota`) |
| E3 soonest-reset-first | done (`sdk/cliproxy/auth/selector_soonest_reset.go`, oracle in quota) |
| E6 affinity audit | done (`internal/agentic/audit`, routing plan endpoint, pinned-thread test) |
| E5 ClickHouse sink | done (`internal/agentic/clickhouse`, `ops/clickhouse`, `skills/cliproxy-data`); needs a live ClickHouse to validate end to end |
| E4 dashboard | done (`web/panel` subtree, `internal/agentic/panel` embed, `make panel`); chart spacing still needs a visual pass against live data |
| E8 branding/docs | README banner and AGENTS.md notes done |

Not yet exercised against real accounts: the poller against live Claude/Codex
usage endpoints and the header observer on real traffic. First run on the Mac
with one credential and watch `GET /v8/management/agentic/quota/accounts`.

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
- The dashboard lives **in this repo**. The upstream panel
  ([Cli-Proxy-API-Management-Center](https://github.com/router-for-me/Cli-Proxy-API-Management-Center),
  React + Vite + TS, zustand, react-router, i18next, no chart lib) is vendored
  into `web/panel/` with `git subtree` so upstream panel fixes can still be
  pulled (`git subtree pull --prefix web/panel <panel-remote> main --squash`).
  The Vite build emits a single `management.html` into
  `internal/agentic/panel/dist/`, which is `go:embed`ded and served at
  `/management.html` when `management.embedded-panel: true` (fork default).
  That flag also disables the GitHub auto-updater in
  `internal/managementasset`. A separate panel repo can be split out later
  if it ever becomes worth maintaining.
- Dev loop before the hub exists: run the proxy on the Mac with
  `CGO_ENABLED=0 go run ./cmd/server --config config.dev.yaml` and
  `cd web/panel && bun run dev` with the Vite proxy pointed at `:8317`.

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

### E4. Quota dashboard (TypeScript, `web/panel/` in this repo)

Vendor the Management Center with `git subtree`, then rebuild
`src/features/quota` to match the screenshot. Keep the rest of the panel as
is so subtree pulls stay cheap.

- Embedding (Go side, small): `internal/agentic/panel` with
  `//go:embed dist/management.html`, a route override for
  `/management.html`, and `management.embedded-panel` config flag that
  short-circuits `managementasset` download and auto-update. A `make panel`
  target (or `go generate`) runs the Vite build; CI builds the panel before
  `go build` so the embedded file is never stale. Commit the built
  `dist/management.html` so `go build` works without Node.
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
  credits, resets with "Use reset"). xAI/Kimi/Meta cards stay as upstream
  ships them (low priority).
- Chart library: the panel has none. Recommend uPlot (small, fast, canvas)
  or a hand-rolled SVG chart; avoid pulling in recharts for one view.
- Dark theme matches the existing panel theme tokens; coral for Claude,
  blue for Codex.
- Branding: rename the wordmark to agentic-proxy; everything else stays.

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
- ClickHouse runs on a separate LAN host (not live yet). Until then,
  develop against `docker run clickhouse/clickhouse-server` locally; ship
  `ops/clickhouse/docker-compose.yml` and `ops/clickhouse/config.d/` with
  the recommended settings (ZSTD, TTL, listen on the LAN only) for that
  host. The sink must tolerate the host being down: buffer to a bounded
  on-disk spool (default 512 MB) and replay when it comes back.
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
| 0 | E7, E1 | Dev config on the Mac; T3 compat regression tests; ops scripts and hub config template ready for the lab box when it comes online. |
| 1 | E2 | Quota store and poller live; `t3-source` endpoint; data accumulating for charts. |
| 2 | E3, E6 | Soonest-reset-first with affinity audit endpoint. |
| 3 | E4 | Panel vendored and embedded; dashboard matches screenshot. |
| 4 | E5 | ClickHouse sink with spool; `cliproxy-data` skill. Needs the ClickHouse host, but can be built against a local container. |

Nothing above needs the hub machine to exist. All of it can be developed and
tested on the Mac with one or two real accounts in a dev `auths/` dir, then
moved to the Linux hub (systemd user unit, Tailscale serve) once the lab is
online. E3, E4 and E5 are independent of each other and can run as parallel
threads once E2 lands.

## Decisions (2026-12-05)

- ClickHouse: separate machine on the home LAN, not live yet. Sink must spool
  while it is down.
- Panel: embedded in this repo (`web/panel/` via git subtree, `go:embed`).
  No separate repo for now.
- Hub: a Linux box with systemd in the home lab, not online yet. Develop on
  the Mac meanwhile.
- Providers: Claude and Codex first. xAI, Kimi, Meta, Antigravity are
  wanted eventually but not prioritized; keep the quota store
  provider-agnostic so they slot in later.

## Open questions

1. Chart library for the panel (uPlot vs hand-rolled SVG). Default: uPlot.
2. Whether to keep the `cli-proxy-api` binary name for installer
   compatibility or rename to `agentic-proxy`. Default: keep.

## Decision 2026-12-07: Oh My CPA vs. the embedded panel

Evaluated [WizisCool/oh-my-cpa](https://github.com/WizisCool/oh-my-cpa) (separate Go+React
console on :8080, SQLite usage store, OpenRouter pricing, plugin store that runs
third-party code with the management credential, MCP agent). Decision: do not deploy it.
It would add a second service and a second usage store next to ClickHouse, and its plugin
store widens the attack surface on a box that holds every subscription token. We stay on
Theo's shape: one hub binary, embedded panel, ClickHouse as the only archive, the
`cliproxy-data` skill as the agent-facing data path.

Borrow from it selectively, inside the embedded panel (E9):

1. **Observability page**: ClickHouse status (connected, queue, spool, last flush, replay),
   sessions audit (`/agentic/sessions`), routing plan (`/agentic/routing/plan`).
2. **Request explorer**: canned, allowlisted ClickHouse queries served by the hub
   (`/v8/management/agentic/clickhouse/query/<name>`), with filters by model, provider,
   key, status, and day. Insights-style aggregates reuse the same endpoint. No raw SQL
   from the browser.
3. **Cost estimate** for metered providers only (Vertex, xAI) from a static price table.
   Subscriptions stay quota-only, as Theo shows them.

Out of scope: plugins, marketplace, MCP agent chat, SQLite shadow store.

## E10 (2026-12-07): panel overhaul after the OMC review

Design spec: `DESIGN.md`. Branches run in parallel, merged by hand.

- **E10a Whitelabel and onboarding.** Wordmark + mark, no logo image; remove
  the APIKEY.FUN quick start, sponsor cards and bundles, the Kimi register
  prompt and "quick connect"; README sponsor block out. Providers and
  Accounts pages gain embedded per-provider connect guidance with deep links
  (Anthropic, OpenAI/Codex, Google Vertex service account, AI Studio, Kimi
  Code console, xAI, Antigravity) and a service-account JSON upload for
  Vertex. Rename nav to Connect / Observe / Control groups.
- **E10b Dashboard.** Keep the native dashboard; add period selector with
  comparison deltas, token breakdown (input/output/cache read/reasoning),
  success rate, RPM/TPM, cache rate, token trend by model, models and clients
  breakdown, credential quota strip, live sessions. Works without ClickHouse.
- **E10c Requests and Insights (E9 step 2).** Hub serves allowlisted
  ClickHouse queries; panel gets a Requests page (filters, timeline, detail
  drawer with bodies) and an Insights page (period compare, tokens by model
  and day, breakdown by model/client/key/provider, latency P50/P95, failure
  causes). Disabled state when the sink is off.
- **E10d Playground.** Send a prompt through the hub to any catalog model,
  streamed, with the serving credential and token usage shown. Replaces the
  curl-based testing we had to do for Vertex.
- **E10e Design pass.** After merges: spacing, sizing, type scale,
  capitalization and empty states per `DESIGN.md` on every page, light and
  dark. Also rehome the Observability sections: Routing Plan becomes a
  "Live Drain Order" panel on the Routing page; Sessions Audit becomes a
  Sessions tab on the Requests page; what remains (ClickHouse Sink, quota
  poller status, cooldowns) is renamed Hub Health under Control. The
  ClickHouse card becomes a throughput view: rows per minute for the last
  hour (status endpoint now returns `throughput`), archive size and row
  count from ClickHouse, retention, and health facts (queue, spool, dropped,
  failures, last error) shown only when non-zero; Replay spool appears only
  when the spool holds data. Also fix the stock all-caps stat labels on
  these cards (DESIGN.md: never all caps).
- **E10f API Keys page** (2026-12-08, done). Dedicated Connect page for the
  hub's access keys (`api-keys`): create/revoke straight to config, local
  nicknames, strength, 24h traffic from the archive when on, deep link to
  Requests by `api_key_hash`, and copy-ready Claude Code / Codex / OpenAI
  snippets. Config → Access keeps its editor and links to the page.

Not adopted from OMC: plugins and store, community ranking, agent chat,
OpenRouter pricing sync (cost stays a static table for metered providers).

### Costs (2026-12-08)

Realtime Costs page under Observe, driven by list-price estimates per
request. `internal/agentic/pricing` holds one static table (USD per million
tokens: input, output, cache read, cache write; keyed by model prefix or glob,
longest match wins; `AsOf = 2026-12-08`) covering the Claude, OpenAI/Codex,
Gemini, Kimi, Grok, DeepSeek, Qwen and GLM families the registry lists, plus
`observability.pricing` overrides (`{model, input, output, cache-read,
cache-write}`) and a `Billing(provider, authKind)` classifier (metered vs
subscription). `GET /v8/management/agentic/pricing` returns the effective
table. The ClickHouse query layer prices `requests` rows and the `request`
detail in Go (`cost_usd`, `priced`) and adds `costs_summary` (window compare
plus 5m/15m/60m burn), `costs_series` (bucket x model|client|key|auth) and
`costs_breakdown` (model|client|key|auth|provider); SQL only sums tokens per
model, Go applies the table, so prices change without touching stored rows.
The panel page (`web/panel/src/features/costs`) has the period control
(default 1h), a live toggle (10 s poll, paused while hidden), spend / burn /
projection / unpriced KPIs, the burn chart (stacked USD by group with a
cumulative-spend strip sharing the x axis), the attribution table, and the
requests table with client / key / account / session / est. cost. The
Requests page's cost column and drawer now show the same estimate.
Subscription credentials are quota-billed, so every figure is labelled an
estimate at list price; the pricing rows for models newer than the table's
sources (gpt-5.5+, gpt-6, gemini-4, kimi-k3) carry the nearest sibling's
price and are marked "assumed" in `table.go`.

### Cooldown recovery (2026-12-07)

A credential cooled down by a 429 stayed blocked after a plan upgrade even
though the usage endpoint showed fresh quota; only the manual "clear cooldown"
action helped. Fix in `internal/agentic/quota/recover.go`: every successful
usage poll (manual refresh, periodic loop, or the new debounced verification
poll 10 s after any 429) runs `ReconcileCooldown`, which calls
`Manager.ResetQuota` when the credential has a quota-shaped cooldown but every
window shows remaining share above `headroom-percent` or has passed its reset.
Auth failures and non-quota cooldowns are left alone. The refresh endpoint now
returns the credential's remaining cooldowns so the UI can say what it did.

### Persistence (2026-12-08)

Numbers on several panel pages went to zero after a hub restart because the
fork's aggregators were memory only. Audit of what backs each page:

| Store | Pages | State after restart |
| --- | --- | --- |
| `quota` bbolt (`<auth-dir>/agentic-quota.db`, snapshots + samples) | Routing, Accounts, quota strip | durable (unchanged) |
| `stats.Tracker` hourly cells (`GET /v8/management/agentic/usage/summary`) | Dashboard | **now durable**: snapshot to `<auth-dir>/agentic-stats.json` |
| `audit.SessionTracker` (`GET /v8/management/agentic/sessions`) | Requests > Sessions tab | **now durable**: snapshot to `<auth-dir>/agentic-sessions.json` |
| `clickhouse` throughput ring (120 one-minute buckets) | Hub Health card | volatile by design: a live view of the sink's last 2 h |
| `clickhouse` spool (`spool-dir`) | none directly | durable (unchanged); replays into ClickHouse |
| upstream `coreauth.Auth` recent-request buckets (20 x 10 min) | Providers, stock dashboard fallback (`api-key-usage`) | volatile upstream state, 200 min horizon, not worth persisting |
| upstream usage queue (`/v0/management/usage-queue`) | T3 Code poller | volatile by design, 60 s retention; upstream has no persistence option, so `usage-statistics-enabled` just stays on |

How the two new snapshots work (`internal/agentic/snapshot` is the shared
helper): the tracker marks itself dirty on every record, a loop started from
`Extensions.Start` flushes every 60 s when dirty and once more when the run
context is cancelled, and `Extensions.Close` flushes again before the quota
store closes. Files are versioned JSON (`{"version":1,...}`) written through a
temp file + rename; a version mismatch or corrupt file is logged and ignored
rather than guessed at. On load the stats tracker drops hours older than its
61-day retention and the session tracker re-applies its LRU bound. Kept as
separate JSON files rather than the quota bbolt handle so they work with the
quota subsystem disabled and stay greppable. Both trackers bound their state:
stats is 61 days x (provider, model, client) cells, sessions is 2000 entries,
so the files stay in the hundreds of KB.

Dashboard summary source: when the ClickHouse sink is enabled,
`clickhouse.Service.SummaryProvider` answers `usage/summary` from the archive
(one grouped query per request over the period plus its comparison window,
by hour, model and `api_key_hash`, mapped back to the masked client label via
the configured `api-keys`; keys no longer in the config show as `key…<hash>`).
The rows go through the same `stats.SummarizeCells` the tracker uses, so
periods, viewer offset, client filter and trend buckets are identical. If the
sink is disabled, unreachable, or the query fails, the handler falls back to
the in-memory tracker. The response gains `source: "clickhouse" | "memory"`;
nothing else in the shape changed, so the panel needs no update.
