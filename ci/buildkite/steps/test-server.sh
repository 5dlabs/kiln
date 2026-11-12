#!/usr/bin/env bash
# The GitHub `test_server` job. $1 is the shard as `index/total`; $2 receives the thread
# transfer measurements, which only the shard that runs the transfer budget test writes.
set -euo pipefail
shard="${1:?shard as index/total}"
artifacts="${2:?artifacts directory}"
mkdir -p "$artifacts"

node apps/server/node_modules/playwright-core/cli.js install --with-deps --only-shell chromium

export T3CODE_TRANSFER_BUDGET_REPORT_PATH="$artifacts/t3code-transfer-budget.md"
export T3CODE_TRANSFER_BUDGET_RESULT_PATH="$artifacts/thread-transfer-result.json"
export T3CODE_TRANSFER_BUDGET_SCENARIOS_PATH="$artifacts/thread-transfer-scenarios.json"
vp run test:cached -- --shard "$shard" \
  --uncached apps/server/integration/transferBudgetV2.integration.test.ts \
  --verify-hits 1 apps/server
