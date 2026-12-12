#!/usr/bin/env bash
# Regenerates tests/fixtures/cpa-quota/*.json using the real plugin code (v0.3.0).
set -euo pipefail

REPO_URL="https://github.com/dinhkarate/cpa-quota-api-extension.git"
TAG="v0.3.0"

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/../.." && pwd)"
dest="${1:-$root/tests/fixtures/cpa-quota}"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

git clone --depth 1 --branch "$TAG" "$REPO_URL" "$tmp/plugin"
cp "$here/gen_sample_test.go.txt" "$tmp/plugin/zz_sample_test.go"
mkdir -p "$tmp/out" "$dest"
(cd "$tmp/plugin" && SAMPLE_OUT="$tmp/out" go test -run TestZZWriteSamples -count=1 -v .)
cp "$tmp/out/"{quotas,health,incidents,status}.json "$dest/"
echo "Fixtures written to $dest"
