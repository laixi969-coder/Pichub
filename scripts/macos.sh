#!/bin/bash
# Local Apple Silicon release. Use a separate signed and notarized pipeline for public distribution.
set -euo pipefail
cd "$(dirname "$0")/.."
npm run dist:mac
app=dist/mac-arm64/PICHUB.app
codesign --force --deep --sign - "$app"
codesign --verify --deep --strict --verbose=1 "$app"
version="$(node -p "require('./package.json').version")"
image="dist/PICHUB-$version-mac-arm64.dmg"
stage="$(mktemp -d "${TMPDIR:-/tmp}/PICHUB.XXXXXXXX")"
trap 'rm -rf "$stage"' EXIT
ditto "$app" "$stage/PICHUB.app"
ln -s /Applications "$stage/Applications"
hdiutil create -quiet -ov -format UDZO -volname PICHUB -srcfolder "$stage" "$image"
hdiutil verify "$image" | tail -n 2
echo "$image"
