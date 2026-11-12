#!/usr/bin/env bash
# The GitHub `rust` job.
set -euo pipefail

for crate in resource-monitor kde-snap-shot hyprland-snap-shot; do
  cargo fmt --manifest-path "native/$crate/Cargo.toml" -- --check
done
for crate in resource-monitor kde-snap-shot hyprland-snap-shot; do
  cargo test --locked --manifest-path "native/$crate/Cargo.toml"
done
