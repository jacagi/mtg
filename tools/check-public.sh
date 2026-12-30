#!/usr/bin/env bash
# Run from the web root with Playwright installed and an offline OCR site.
set -euo pipefail
export TZ=UTC
site=${1:?Pass the staged site directory}
cmp index.html "$site/index.html"
out=$(mktemp -d)
trap 'rm -rf -- "$out"' EXIT

node tools/check-github.js
node tools/check-scryfall.js
node tools/check-imports.js
node tools/check-scan.js "$site"
# Limit the number of simultaneous browser contexts on hosted runners.
for parts in 'look rulings' 'sets legendary want' 'rules mana shared' 'builder ideas' 'value moves price'; do
  read -ra names <<< "$parts"
  node tools/check-page.js --synthetic "$out" "${names[@]}"
done
