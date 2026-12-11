#!/usr/bin/env bash
# Formatting check and unit tests for Linux/desktop native Rust crates.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"

ensure_rust_dbus_daemon() {
  local tools_dir dbus_sysroot bin_dir arch mm_arch mm_bin
  [ "$(uname -s)" = "Linux" ] || return 0

  # Keep rust's user-space tools isolated from install's .ankra-run/tools since both run in parallel.
  if [ -n "${ANKRA_RUN_ID:-}" ] || [ "$REPO_ROOT" = "/workspace" ]; then
    tools_dir="$REPO_ROOT/.ankra-run/cargo/tools"
  else
    tools_dir="$(dirname "${CARGO_HOME:-$HOME/.cargo}")/tools"
  fi
  dbus_sysroot="$tools_dir/dbus-sysroot"
  bin_dir="$tools_dir/bin"

  if [ -d "$dbus_sysroot/bin" ]; then
    export PATH="$dbus_sysroot/bin:$PATH"
  fi

  if ! command -v dbus-daemon >/dev/null 2>&1; then
    mkdir -p "$bin_dir"
    arch="$(uname -m)"
    case "$arch" in
      x86_64|amd64) mm_arch="linux-64" ;;
      aarch64|arm64) mm_arch="linux-aarch64" ;;
      *)
        echo "Unsupported Linux architecture for dbus bootstrap: $arch" >&2
        exit 1
        ;;
    esac

    mm_bin="$bin_dir/micromamba"
    if [ ! -x "$mm_bin" ]; then
      # Download raw micromamba binary directly without requiring bzip2 in rust:1-bookworm.
      curl -fsSL "https://github.com/mamba-org/micromamba-releases/releases/latest/download/micromamba-${mm_arch}" \
        -o "$mm_bin.tmp"
      chmod +x "$mm_bin.tmp"
      mv -f "$mm_bin.tmp" "$mm_bin"
    fi

    rm -rf "$dbus_sysroot"
    "$mm_bin" create -y -r "$tools_dir/mamba-root" -p "$dbus_sysroot" \
      -c conda-forge --override-channels \
      dbus
    export PATH="$dbus_sysroot/bin:$PATH"
  fi

  dbus-daemon --version
}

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

ensure_rust_dbus_daemon

for crate in resource-monitor kde-snap-shot hyprland-snap-shot; do
  cargo fmt --manifest-path "native/$crate/Cargo.toml" -- --check
done
for crate in resource-monitor kde-snap-shot hyprland-snap-shot; do
  cargo test --locked --manifest-path "native/$crate/Cargo.toml"
done
