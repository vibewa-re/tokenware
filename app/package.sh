#!/usr/bin/env bash
# Builds the installers for a target, or for this machine, into app/out/.
# The README says what it needs.
set -euo pipefail
cd "$(dirname "$0")"

target=${1:-$(rustc --print host-tuple)}
bin=${CARGO_TARGET_DIR:-target}/$target/release/tokenware
cargo build --release --locked --target "$target"

case $target in
  x86_64-*windows*)
    # Rune's own installer holds the app twice, which makes it several times as large.
    version=$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml)
    MSYS2_ARG_CONV_EXCL='*' "${ISCC:-/c/Program Files (x86)/Inno Setup 6/ISCC.exe}" \
      "/DVersion=$version" "/DExe=$(cygpath -aw "$bin.exe")" installer.iss
    exit
    ;;
  *apple*) icon=icon.icns category=public.app-category.developer-tools formats=(dmg) ;;
  *linux*) icon=128x128@2x.png category=Development formats=(deb appimage) ;;
  *) echo "Can't package for $target" >&2; exit 1 ;;
esac
# shellcheck disable=SC2068
rune bundle --target "$target" \
  --bin-path "$bin" \
  --icon "icons/$icon" \
  --category "$category" \
  --out-dir out ${formats[@]/#/--format }
