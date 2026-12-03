# Theo Browne's hub setup (reference)

Condensed from his hub guide gist
(https://gist.github.com/t3dotgg/59a521d2ee8d70aaf90e280c175072af), the
videos listed below, and a Gemini write-up. This is what agentic-proxy is
replicating. His private fork is called **Prox** and is not public.

## Topology

- One always-on home Linux box (residential IP, never a VPS or VPN) runs the
  proxy and holds every Claude and Codex OAuth login. Check with
  `curl -s https://ipinfo.io/org` and abort on AWS, Hetzner, DO, OVH.
- Bound to `127.0.0.1:8317`, exposed over the tailnet with
  `tailscale serve --bg --https=8317 http://127.0.0.1:8317`.
- `systemctl --user enable --now cliproxyapi` plus `loginctl enable-linger`;
  mask sleep/suspend targets.
- Every laptop and Linux box points Claude Code and Codex at
  `https://<box>.<tailnet>.ts.net:8317`.

## config.yaml (v8)

```yaml
config-version: 8
server:
  host: "127.0.0.1"
  port: 8317
  trusted-proxies: ["127.0.0.1", "::1"]
management:
  allow-remote: true
  secret-key: "<management-secret>"
access:
  api-keys: ["<access-key>"]
routing:
  strategy: "round-robin"      # Prox replaces this with soonest-reset-first
  session-affinity: true
  session-affinity-ttl: "1h"
  retry:
    request-retry: 3
    max-retry-interval: 30
```

## Logins

- Codex: `./cli-proxy-api -codex-device-login` (device code, headless).
  `token_invalidated` 401 means rerun it.
- Claude: `./cli-proxy-api -claude-login -no-browser`, with
  `ssh -L 54545:localhost:54545 <box>` from the laptop for the callback.
- Bench an account: add `"disabled": true` to its JSON in `~/.cli-proxy-api`.

## Client wiring

Claude Code `~/.claude/settings.json`:

```json
{ "env": { "ANTHROPIC_BASE_URL": "https://<box>.<tailnet>.ts.net:8317",
           "ANTHROPIC_AUTH_TOKEN": "<access-key>" },
  "promptCacheTtl": "1h" }
```

(`promptCacheTtl` is a community-reported fix for Claude Code dropping to a
5-minute cache TTL behind a custom base URL. Verify.)

Codex `~/.codex/config.toml`:

```toml
model_provider = "cliproxy"
[model_providers.cliproxy]
name = "CLIProxyAPI"
base_url = "https://<box>.<tailnet>.ts.net:8317/v1"
wire_api = "responses"
requires_openai_auth = false
supports_websockets = true
experimental_bearer_token = "<access-key>"
```

Parallel clean installs: `CLAUDE_CONFIG_DIR=~/.claude-hub claude`,
`CODEX_HOME=~/.codex-hub codex`.

## What Prox adds over upstream

1. **Soonest-reset-first routing.** Drain the account whose window resets
   soonest; leave accounts with days remaining untouched. Not upstream;
   upstream has static `priority` and `weight` only.
2. **Session affinity, audited.** Enabled in config; he watches prompt-cache
   read/write ratios to make sure threads never hop accounts mid-thread.
3. **Codex over WebSockets.** `supports_websockets = true` on the client,
   `websockets: true` on the auth file.
4. **Rebuilt Quota Management page** (see `assets/theo-prox-quota-2026-10.png`):
   pooled percent hero per provider (e.g. `555% of 600%`), KPI strip
   (Pool empty, First empty, Next reset, Burn last 3h), recorded vs projected
   time series with refill annotations, Remaining / Drain rate / Burn rate
   modes, 1h/3h/6h lookback, "Future usage" forecast, Accounts overlay,
   date range, provider filter pills, Show emails privacy toggle, Refresh all.
   Per-account rows with nicknames, last-polled, percent left, reset
   countdown. Codex table with plan badges, 7-day limit, credits, resets.
5. **ClickHouse full request/response logging** on his NAS: every prompt and
   completion from 12+ machines. ~500B tokens over 6 months in ~6 GB.
   Queried from T3 Code via a `cliproxy-data` skill (cache reads, cache
   writes, uncached input, output, request counts). Used for failure
   auditing and as a distillation dataset.

## Rules he follows

- Never sign in on a VPS or VPN. Single residential egress IP.
- Claude subs only ever used by Claude Code through the proxy.
- Don't proxy Gemini on a primary Google account.
- Disable "improve the model" in both Claude and Codex settings.
- Never serve other people's traffic.
- Codex resets push the weekly timer back to 7 days from reset; Claude
  resets refill to 100% without moving the reset timestamp.

## Source videos

- If you have a Claude sub, watch this (Oct 2, 2026): youtube.com/watch?v=D8PikZ1KhUo (UI at 17:51-22:25, 26:55-29:02)
- I need you to hear me out (GPT inside Claude Code): youtube.com/watch?v=Noo0NWD0gHU
- You're using AI agents wrong (bb1, Tailscale): youtube.com/watch?v=q1D90-uGvBg
- How To Give Claude Unlimited Usage (7-account loops): youtube.com/watch?v=NBCM_ZoWZo8
- I can't believe Pewdiepie made this (Nov 5, 2026, Prox + ClickHouse): youtube.com/watch?v=tc8GNdrhozA (UI 11:31-11:47, 12:19; ClickHouse 12:59-13:13, 14:09-14:43, 14:58-15:04)
