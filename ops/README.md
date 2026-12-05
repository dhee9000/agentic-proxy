# agentic-proxy ops

Everything needed to stand up the hub on a Linux box with systemd and wire
clients to it. Mirrors the playbook in `docs/agentic-proxy/theo-setup-notes.md`.

## Hub (one time)

```bash
# 1. Preflight: residential IP, sleep targets, linger, port free
bash ops/scripts/preflight.sh

# 2. Build (no cgo) and install
CGO_ENABLED=0 go build -o ~/agentic-proxy/cli-proxy-api ./cmd/server
cp ops/config.hub.example.yaml ~/agentic-proxy/config.yaml   # then edit secrets

# 3. Always-on user service
mkdir -p ~/.config/systemd/user
cp ops/systemd/agentic-proxy.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now agentic-proxy
loginctl enable-linger "$USER"

# 4. Tailscale front door (binds 127.0.0.1:8317 -> https://<box>.<tailnet>.ts.net:8317)
bash ops/scripts/tailscale-serve.sh

# 5. Sign in accounts (run on the hub)
bash ops/scripts/login-codex.sh     # device code flow
bash ops/scripts/login-claude.sh    # prints the SSH tunnel to open first
```

## Clients (each machine)

- Claude Code: merge `ops/clients/claude-settings.json` into `~/.claude/settings.json`.
- Codex: append `ops/clients/codex-config.toml` to `~/.codex/config.toml`.
- Keep a clean install alongside: `CLAUDE_CONFIG_DIR=~/.claude-hub claude`,
  `CODEX_HOME=~/.codex-hub codex`.
- macOS with open-source tailscaled: if `*.ts.net` does not resolve,
  `sudo mkdir -p /etc/resolver && echo "nameserver 100.100.100.100" | sudo tee /etc/resolver/<tailnet>.ts.net`.

Verify:

```bash
curl -s https://<box>.<tailnet>.ts.net:8317/v1/models -H "Authorization: Bearer <access-key>" | head -c 300
```

## T3 Code

Settings -> Providers -> Usage providers -> Add hub, URL
`https://<box>.<tailnet>.ts.net:8317`, key = `management.secret-key`.
For Codex pick "Use existing CLI". Set each provider instance's endpoint to
the same origin so threads show hub limits.

## Benching an account

Add `"disabled": true` to its JSON under the auth dir. Takes effect without a
restart. Remove it to return the account to rotation.

## Rules

- Hub on a residential IP only. Never a VPS, never through a VPN.
- Claude subscriptions only ever used by Claude Code through this proxy.
- Never serve anyone else's traffic.
- Turn off "improve the model" in Claude and Codex account settings.
