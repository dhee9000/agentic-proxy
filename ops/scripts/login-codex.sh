#!/usr/bin/env bash
# Codex sign-in on the hub via device code (works headless).
# If a grant later returns token_invalidated (401), rerun this script.
set -euo pipefail
cd "${HUB_DIR:-$HOME/agentic-proxy}"
./cli-proxy-api --config config.yaml -codex-device-login "$@"
