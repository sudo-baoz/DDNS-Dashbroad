#!/usr/bin/env bash
# Runs a Playwright suite in the same container image as CI:
#   scripts/playwright-in-docker.sh test:visual                      compare with the baselines
#   scripts/playwright-in-docker.sh test:visual --update-snapshots   make new ones; review them first
#   scripts/playwright-in-docker.sh test:e2e --project Firefox
# Fonts render differently on every OS, so baselines must come from here. See docs/UI-TESTING.md.
set -euo pipefail
cd "$(dirname "$0")/.."

version=$(node -p "require('@playwright/test/package.json').version")
results="test-results/docker-${1//:/-}" # one folder each: Playwright empties it first
mkdir -p e2e/demo/baselines "$results"

# The source is copied, so the container never touches node_modules, .next or databases here
git ls-files -z --cached --others --exclude-standard -- ':!screenshots' |
  while IFS= read -r -d '' file; do if [ -f "$file" ]; then printf '%s\0' "$file"; fi; done |
  COPYFILE_DISABLE=1 tar --no-xattrs --null -T - -cf - |
  docker run --rm -i --ipc=host \
    -v pulsedns-playwright-npm:/root/.npm \
    -v "$PWD/e2e/demo/baselines:/baselines" \
    -v "$PWD/$results:/results" \
    "mcr.microsoft.com/playwright:v${version}-noble" \
    bash -c '
      set -e
      mkdir /work && cd /work && tar -xf -
      npm ci --no-audit --no-fund >/dev/null 2>&1
      npm run build >/tmp/build.log 2>&1 || { cat /tmp/build.log; exit 1; }
      suite=$1; shift
      status=0
      npm run "$suite" --ignore-scripts -- --output /results "$@" || status=$?
      cp -r e2e/demo/baselines/. /baselines/
      exit $status
    ' _ "$@"
