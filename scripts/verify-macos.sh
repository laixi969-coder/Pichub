#!/bin/bash
# Verify the delivered read-only disk image. All app/user/browser state is isolated.
set -euo pipefail
cd "$(dirname "$0")/.."
version="$(node -p "require('./package.json').version")"
image="${1:-dist/PICHUB-$version-mac-arm64.dmg}"
mountDir="$(mktemp -d "${TMPDIR:-/tmp}/pichub-volume.XXXXXXXX")"
hdiutil attach -quiet -readonly -nobrowse -mountpoint "$mountDir" "$image"
trap 'hdiutil detach -quiet "$mountDir" && rmdir "$mountDir"' EXIT
export PICHUB_EXECUTABLE="$mountDir/PICHUB.app"
test "$(readlink "$mountDir/Applications")" = /Applications
codesign --verify --deep --strict --verbose=1 "$PICHUB_EXECUTABLE"
test "$(plutil -extract CFBundleName raw "$PICHUB_EXECUTABLE/Contents/Info.plist")" = PICHUB
test "$(plutil -extract CFBundleURLTypes.0.CFBundleURLSchemes.0 raw "$PICHUB_EXECUTABLE/Contents/Info.plist")" = pichub
node tests/desktop.cjs
PICHUB_EXTENDED=1 node tests/desktop.cjs
node tests/journey.cjs
node tests/boundaries.cjs
node tests/bridge-browser.cjs
