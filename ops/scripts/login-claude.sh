#!/usr/bin/env bash
# Claude sign-in on the hub. The OAuth callback lands on localhost:54545 on the
# hub, so from your laptop first run:
#   ssh -L 54545:localhost:54545 <hub>
# then open the printed URL in the laptop browser.
set -euo pipefail
cd "${HUB_DIR:-$HOME/agentic-proxy}"
echo "Reminder: open 'ssh -L 54545:localhost:54545 <hub>' from your laptop before continuing." >&2
./cli-proxy-api --config config.yaml -claude-login -no-browser "$@"
