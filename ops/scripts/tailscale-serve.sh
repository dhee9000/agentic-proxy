#!/usr/bin/env bash
# Expose the loopback-bound hub over the tailnet with TLS on the same port.
set -euo pipefail
PORT="${PORT:-8317}"
tailscale serve --bg --https="$PORT" "http://127.0.0.1:$PORT"
tailscale serve status
echo "hub URL: https://$(tailscale status --json | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["Self"]["DNSName"].rstrip("."))'):$PORT"
