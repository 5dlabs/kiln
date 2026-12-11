#!/usr/bin/env bash
# Daily upstream sync driver invoked by Ankra's scheduled pipeline stage.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"

exec node "$REPO_ROOT/ci/steps/sync-upstream.mjs"
