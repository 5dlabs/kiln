#!/bin/sh
# Make sure the Dagger CLI on PATH is exactly the pinned version; install it
# into BIN_DIR when it is not. Run from a Buildkite step.
#
#   ensure-dagger.sh <version> [BIN_DIR]     install unless already that version
#   ensure-dagger.sh --self-test             check the version matching, no network
#
# Dagger 1.0 prints a version field followed by build metadata. Older CLIs
# report their version on a single line starting with "dagger".
set -eu

version_matches() {
  printf '%s\n' "$1" | awk -v expected="v$2" '
    NR == 1 { matches = ($1 == "version:" && NF == 2 || $1 == "dagger") && $2 == expected }
    END { exit !matches }
  '
}

install_dagger() {
  # SHA-256 pins from https://dl.dagger.io/dagger/releases/1.0.0-beta.21/checksums.txt.
  case "$version:$(uname -s):$(uname -m)" in
    1.0.0-beta.21:Linux:x86_64)
      platform=linux_amd64
      checksum=c5ac777a5c99089869660943381136e22177b59a46412e310c2fef594760a041
      ;;
    1.0.0-beta.21:Linux:aarch64|1.0.0-beta.21:Linux:arm64)
      platform=linux_arm64
      checksum=ba9d55638636918a3404313511bceba5cc0af22f487c1c1b6a5ba60ce70a61bb
      ;;
    1.0.0-beta.21:Linux:armv7l)
      platform=linux_armv7
      checksum=1e0b96bfce0162ad91f68e0a141b9b04a51bfbb0e436b30c763ca0fd0dbbc973
      ;;
    1.0.0-beta.21:Darwin:x86_64)
      platform=darwin_amd64
      checksum=fdbe191c965d240ee9cc90719fa9dca1586805cbb89b0a0087314a84a0937354
      ;;
    1.0.0-beta.21:Darwin:arm64)
      platform=darwin_arm64
      checksum=781f4862c022a19b9a4c498b59e1d9cfda1ee3cdc8ce210e4545bd8842a7416d
      ;;
    *)
      echo "ensure-dagger: no archive checksum pinned for v$version on $(uname -s)/$(uname -m)" >&2
      exit 1
      ;;
  esac

  archive="dagger_v${version}_${platform}.tar.gz"
  tmp_dir="$(mktemp -d)"
  trap 'rm -rf "$tmp_dir"' 0
  curl -fsSL --max-time 120 "https://dl.dagger.io/dagger/releases/$version/$archive" -o "$tmp_dir/$archive"
  if command -v sha256sum >/dev/null 2>&1; then
    printf '%s  %s\n' "$checksum" "$tmp_dir/$archive" | sha256sum -c -
  else
    printf '%s  %s\n' "$checksum" "$tmp_dir/$archive" | shasum -a 256 -c -
  fi
  tar -xzf "$tmp_dir/$archive" -C "$tmp_dir" dagger
  mkdir -p "$bin_dir"
  install "$tmp_dir/dagger" "$bin_dir/dagger"
}

if [ "${1:-}" = "--self-test" ]; then
  want="1.0.0-beta.21"
  ok() { version_matches "$1" "$want" || { echo "self-test: should match: $1" >&2; exit 1; }; }
  no() { ! version_matches "$1" "$want" || { echo "self-test: should not match: $1" >&2; exit 1; }; }
  ok "dagger v1.0.0-beta.21"
  ok "dagger v1.0.0-beta.21 (image://registry.dagger.io/engine:v1.0.0-beta.21) linux/amd64"
  hosted_output="version:     v1.0.0-beta.21
commit:      a7a2e64e
dirty:       no
platform:    linux/amd64
runner-host: image://registry.dagger.io/engine:v1.0.0-beta.21"
  ok "$hosted_output"
  no "$(printf '%s\n' "$hosted_output" | sed '1s/beta.21/beta.210/')"
  no "$(printf '%s\n' "$hosted_output" | sed '1s/beta.21/beta.26/')"
  no "$(printf '%s\n' "$hosted_output" | sed '1s/beta.21/beta.21-extra/')"
  no "runner-host: image://registry.dagger.io/engine:v1.0.0-beta.21"
  no "dagger v1.0.0-beta.210"
  no "dagger v1.0.0-beta.2"
  no "dagger v1.0.0-beta.26 (image://registry.dagger.io/engine:v1.0.0-beta.26) linux/amd64"
  no "dagger v1x0.0-beta.21"
  no ""
  echo "ensure-dagger self-test: ok"
  exit 0
fi

version="${1:?usage: ensure-dagger.sh <version> [BIN_DIR] | --self-test}"
bin_dir="${2:-$HOME/.local/bin}"
PATH="$bin_dir:$PATH"
export PATH

if have="$(dagger version 2>/dev/null)" && version_matches "$have" "$version"; then
  echo "$have"
  exit 0
fi

install_dagger
if ! have="$("$bin_dir/dagger" version 2>/dev/null)" || ! version_matches "$have" "$version"; then
  echo "ensure-dagger: wanted v$version, the CLI reports: ${have:-nothing}" >&2
  exit 1
fi
echo "$have"
