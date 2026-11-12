#!/usr/bin/env bash
# The GitHub `build` job: typecheck, desktop build, and both boot checks.
# $1 is where the desktop launch check writes its artifacts.
set -euo pipefail
artifacts="${1:?artifacts directory}"
mkdir -p "$artifacts"

vp run --filter @t3tools/desktop ensure:electron
vpr typecheck
vp run build:desktop
node apps/desktop/scripts/verify-preload-bundle.mjs

electron=$(node -p "require('./apps/desktop/node_modules/electron')")
xvfb-run -a node scripts/smoke-desktop-app.ts --executable "$electron" --app apps/desktop \
  --artifacts-dir "$artifacts/desktop-launch-check"

node apps/web/node_modules/playwright/cli.js install --with-deps --only-shell chromium
node apps/web/scripts/verify-built-boot.ts
