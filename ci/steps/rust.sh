#!/usr/bin/env bash
# Formatting check and unit tests for Linux/desktop native Rust crates.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"

if [ -n "${CARGO_HOME:-}" ]; then
  mkdir -p "$CARGO_HOME"
fi
if [ -n "${RUSTUP_HOME:-}" ]; then
  mkdir -p "$RUSTUP_HOME"
fi

if ! cargo fmt --version >/dev/null 2>&1; then
  rustup toolchain install stable --profile minimal --component rustfmt --no-self-update
  rustup default stable
fi

for crate in resource-monitor kde-snap-shot hyprland-snap-shot; do
  cargo fmt --manifest-path "native/$crate/Cargo.toml" -- --check
done
for crate in resource-monitor kde-snap-shot hyprland-snap-shot; do
  cargo test --locked --manifest-path "native/$crate/Cargo.toml"
done
