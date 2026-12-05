# Fleet provisioning spec

Hand this file to an agent (T3 Code, Claude Code) with SSH access to a new
machine. It should end with the box on the tailnet and both CLIs pointed at
the hub.

## Inputs

- `HUB_URL`: `https://<box>.<tailnet>.ts.net:8317`
- `ACCESS_KEY`: one of `access.api-keys` from the hub config
- Tailscale auth key or interactive `tailscale up`

## Steps

1. Base tools: `git`, `curl`, `jq`, `ripgrep`, `fd`, `tmux`, `btop`, Node LTS
   (via fnm or nvm), Python 3, `bun`.
2. CLIs: `npm i -g @anthropic-ai/claude-code @openai/codex`.
3. Tailscale: install, `tailscale up`, confirm `tailscale ping <hub>`.
4. Claude Code: write `ops/clients/claude-settings.json` into
   `~/.claude/settings.json` with `HUB_URL` and `ACCESS_KEY` substituted.
   If a personal login should stay untouched, write it to
   `~/.claude-hub/settings.json` and alias `claude-hub='CLAUDE_CONFIG_DIR=~/.claude-hub claude'`.
5. Codex: append `ops/clients/codex-config.toml` to `~/.codex/config.toml`
   (or `~/.codex-hub/config.toml` with `CODEX_HOME`).
6. Verify: `curl -s $HUB_URL/v1/models -H "Authorization: Bearer $ACCESS_KEY" | head -c 200`
   returns a model list, then run `claude -p "say hi"` and `codex exec "say hi"`.
7. T3 Code: `npx t3 serve` on the box, `npx t3 connect` from the laptop;
   add the hub under Usage providers.

## Don'ts

- Do not sign in to Claude or Codex directly on this machine for hub use.
- Do not run the hub itself anywhere but the designated residential box.
