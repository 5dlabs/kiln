#!/usr/bin/env bash
# Formatting check and unit tests for Linux/desktop native Rust crates.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"

for crate in resource-monitor kde-snap-shot hyprland-snap-shot; do
  cargo fmt --manifest-path "native/$crate/Cargo.toml" -- --check
done
for crate in resource-monitor kde-snap-shot hyprland-snap-shot; do
  cargo test --locked --manifest-path "native/$crate/Cargo.toml"
done
