#!/usr/bin/env bash
# Preflight for the hub box. Refuses to continue on a data-center IP.
set -euo pipefail

fail() { echo "FAIL: $*" >&2; exit 1; }
warn() { echo "WARN: $*" >&2; }
ok()   { echo "ok:   $*"; }

echo "== host"; uname -a

echo "== egress IP"
org="$(curl -fsS --max-time 10 https://ipinfo.io/org || true)"
echo "ipinfo org: ${org:-unknown}"
case "${org,,}" in
  *amazon*|*aws*|*hetzner*|*digitalocean*|*ovh*|*google\ cloud*|*microsoft*|*linode*|*vultr*|*oracle*)
    fail "egress looks like a cloud provider. Hub must sit on a residential IP." ;;
  "") warn "could not determine egress org; check manually." ;;
  *) ok "egress org does not look like a data center" ;;
esac

if command -v systemctl >/dev/null; then
  echo "== sleep targets"
  for t in sleep.target suspend.target hibernate.target hybrid-sleep.target; do
    state="$(systemctl is-enabled "$t" 2>/dev/null || true)"
    if [ "$state" = "masked" ]; then ok "$t masked"; else warn "$t is '$state'. Mask with: sudo systemctl mask $t"; fi
  done
  echo "== linger"
  if loginctl show-user "$USER" -p Linger 2>/dev/null | grep -q 'Linger=yes'; then ok "linger enabled"; else warn "run: loginctl enable-linger $USER"; fi
fi

echo "== port 8317"
if command -v ss >/dev/null && ss -ltn | grep -q ':8317 '; then warn "something already listens on 8317"; else ok "8317 free"; fi

echo "== tailscale"
if command -v tailscale >/dev/null; then tailscale status --peers=false 2>/dev/null | head -3 || warn "tailscale not up"; else warn "tailscale not installed"; fi

echo "== clients"
for c in claude codex; do command -v "$c" >/dev/null && echo "$c: $("$c" --version 2>/dev/null | head -1)" || warn "$c not installed (fine on the hub)"; done
echo "preflight done"
