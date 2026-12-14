#!/bin/bash
# Package an already verified macOS release without touching an installed copy.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "$(uname -s)" == Darwin ]] || { echo "macOS required" >&2; exit 1; }
commit="${1:-$(git rev-parse --short=12 HEAD)}"
[[ "$commit" =~ ^[a-f0-9]{12}$ ]] || { echo 'Pass the 12-character application commit.' >&2; exit 1; }
root="$HOME/.local/share/shortlist"
release="$root/releases/$commit"
app="$release/Shortlist.app"
[[ -d "$app" && ! -L "$app" && "$(head -c 12 "$release/COMMIT")" == "$commit" ]]
codesign --verify --deep --strict "$app"
plist="$app/Contents/Info.plist"
[[ "$(plutil -extract CFBundleIdentifier raw -o - "$plist")" == app.shortlist.desktop ]]
version="$(plutil -extract CFBundleShortVersionString raw -o - "$plist")"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
arch="$(lipo -archs "$app/Contents/MacOS/Shortlist")"
[[ "$arch" == arm64 ]] || { echo 'Apple silicon release required' >&2; exit 1; }
name="Atria-$version-arm64.dmg"
[[ ! -e "$release/$name" ]] || { echo 'Existing installer preserved.' >&2; exit 1; }
mkdir -p "$root/builds"
work="$(mktemp -d "$root/builds/dmg-XXXXXXXX")"
mount="$work/mounted"
mounted=false
cleanup() {
  if $mounted; then
    hdiutil detach "$mount" -quiet || { echo "Could not eject test image at $mount" >&2; return 1; }
  fi
  if [[ "$work" == "$root/builds/dmg-"* && -d "$work" ]]; then
    python3 -c 'import os, shutil, sys; p=sys.argv[1]; assert not os.path.ismount(p+"/mounted"); shutil.rmtree(p)' "$work"
  fi
}
trap cleanup EXIT
node desktop/scripts/installer-art.cjs "$work"
uv run --no-project --python 3.12 --with 'dmgbuild==2.0.0' --with 'ds-store==1.3.4' --with 'mac-alias==2.2.4' dmgbuild \
  -s desktop/scripts/installer-settings.py -D "app=$app" -D "background=$work/install.png" \
  "Atria" "$work/$name"
hdiutil verify "$work/$name" -quiet
mkdir "$mount"
hdiutil attach "$work/$name" -readonly -nobrowse -noautoopen -mountpoint "$mount" -quiet
mounted=true
[[ "$(readlink "$mount/Applications")" == /Applications && -s "$mount/.DS_Store" ]]
codesign --verify --deep --strict "$mount/Shortlist.app"
cmp "$app/Contents/_CodeSignature/CodeResources" "$mount/Shortlist.app/Contents/_CodeSignature/CodeResources"
# Install from the mounted image into a throw-away directory, as Finder would.
mkdir "$work/installed"
ditto "$mount/Shortlist.app" "$work/installed/Shortlist.app"
hdiutil detach "$mount" -quiet
mounted=false
(cd desktop && SHORTLIST_TEST_BUNDLE="$work/installed/Shortlist.app" npm run test:package)
(cd "$work" && shasum -a 256 "$name" > "$name.sha256")
mv "$work/$name" "$work/$name.sha256" "$release/"
echo "Verified installer: $release/$name"
