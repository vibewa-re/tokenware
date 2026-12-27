#!/usr/bin/env bash
# Builds the installers for a target, or for this machine, into app/out/.
# Needs rune-cli from the rev in Cargo.toml; the README says how to install it.
set -euo pipefail
cd "$(dirname "$0")"

target=${1:-$(rustc --print host-tuple)}
exe=
case $target in
  *windows*) exe=.exe icon=icon.ico category=Development formats=(win-setup) ;;
  *apple*) icon=icon.icns category=public.app-category.developer-tools formats=(dmg) ;;
  *linux*) icon=128x128@2x.png category=Development formats=(deb appimage) ;;
  *) echo "Can't package for $target" >&2; exit 1 ;;
esac

cargo build --release --locked --target "$target"
# shellcheck disable=SC2068
rune bundle --target "$target" \
  --bin-path "${CARGO_TARGET_DIR:-target}/$target/release/tokenware$exe" \
  --icon "icons/$icon" \
  --category "$category" \
  --out-dir out ${formats[@]/#/--format }
