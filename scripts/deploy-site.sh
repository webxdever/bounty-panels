#!/usr/bin/env bash
# Build and publish the site to cvisionfund02.dot on the PCF devnet (pad = polkadot-app-deploy).
# The first run registers the name (10+ characters, so a small PAS fee) to the key in MNEMONIC.
#   MNEMONIC="…" bash scripts/deploy-site.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
: "${MNEMONIC:?set MNEMONIC to the key that should own cvisionfund02.dot}"
cd "$ROOT"
npm run build
# Always an absolute dist path (contribnet-w3s DEPLOYMENT.md: a relative path once shipped the wrong app).
pad "$ROOT/dist" cvisionfund02.dot --env devnet --js-merkle < /dev/null
echo "Open https://cvisionfund02.dev-dot.li in the Polkadot App"
