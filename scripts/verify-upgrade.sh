#!/bin/bash
# Open only a synthetic legacy library, with two locally built, read-only app images.
set -euo pipefail
cd "$(dirname "$0")/.."
old="$(mktemp -d)"
new="$(mktemp -d)"
cleanup() {
  for dir in "$old" "$new"; do
    if [[ -d "$dir/PICHUB.app" ]]; then hdiutil detach -quiet "$dir"; fi
    rmdir "$dir"
  done
}
trap cleanup EXIT
hdiutil attach -readonly -nobrowse -mountpoint "$old" "$1"
hdiutil attach -readonly -nobrowse -mountpoint "$new" "$2"
PICHUB_UPGRADE_FROM="$old/PICHUB.app" PICHUB_EXECUTABLE="$new/PICHUB.app" node tests/journey.cjs
