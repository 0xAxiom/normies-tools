#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$DIR/../../.." && pwd)"
cd "$REPO"
# Safe local-only replay for this resale receipt. No network, no signing, no transfers.
node src/agent-tools/toolpass-resale-receipt.mjs --snapshot "/Users/axiom/Github/0xAxiom/normies-tools/data/watchlist/snapshots/2026-10-07T16-33-53.json" --token 7593 --buyer 0x2222222222222222222222222222222222222222 --endpoint axiom.premium.mcp --assume-bound --json
"$DIR/verify-receipt.sh"
