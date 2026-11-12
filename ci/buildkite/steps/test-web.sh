#!/usr/bin/env bash
# The GitHub `test_web` job. $1 is the shard as `index/total`.
set -euo pipefail
shard="${1:?shard as index/total}"

node apps/web/node_modules/playwright/cli.js install --with-deps --only-shell chromium
vp run --filter @t3tools/web test --shard "$shard"
