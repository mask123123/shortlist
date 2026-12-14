#!/bin/bash
# Build exactly the committed frontend, backend and desktop code, outside directory sync services.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "$(uname -s)" == Darwin ]] || { echo "macOS required" >&2; exit 1; }
commit="$(git rev-parse --verify HEAD)"
root="$HOME/.local/share/shortlist"
mkdir -p "$root/builds" "$root/releases"
work="$(mktemp -d "$root/builds/mac-XXXXXXXX")"
out="$root/releases/${commit:0:12}"
if [[ -e "$out" ]]; then echo "Release already exists at $out" >&2; rmdir "$work"; exit 1; fi
cleanup_build() { if [[ "$work" == "$root/builds/mac-"* && -d "$work" ]]; then rm -rf -- "$work"; fi; }
trap cleanup_build EXIT
git archive "$commit" web server desktop | tar -xf - -C "$work"
export NEXT_TELEMETRY_DISABLED=1
export npm_config_audit=false npm_config_fund=false npm_config_prefer_offline=true
(cd "$work/web" && npm ci && npm run build)
(cd "$work/desktop" && npm ci && npm run setup:api && npm run package:mac && npm run test:package)
bundle="$work/desktop/dist/standalone"
zip="$(find "$bundle" -maxdepth 1 -type f -name 'Shortlist-*.zip' -print -quit)"
[[ -f "$zip" ]]
mkdir "$work/verified"
ditto -x -k "$zip" "$work/verified"
codesign --verify --strict --deep "$work/verified/Shortlist.app"
cp "$zip" "$work/verified/"
cp "$work/desktop/dist/input-sha256.json" "$work/verified/"
(cd "$work/verified" && shasum -a 256 Shortlist-*.zip > SHA256SUMS && printf '%s\n' "$commit" > COMMIT)
mv "$work/verified" "$out"
echo "Verified package: $out"
