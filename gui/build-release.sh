#!/bin/bash
# Build the downloadable MoleLab.app: a universal Wails app with its own copy of
# Mole inside (Contents/Resources/mole), ad-hoc signed and zipped.
#
#   ./gui/build-release.sh [version]      e.g. ./gui/build-release.sh 0.1.0
#
# Output: gui/build/bin/MoleLab-macos-universal.zip
# Staging happens in a fresh temporary folder; nothing outside gui/build/bin and
# Mole's own gitignored bin/ build outputs is written. Nothing is installed.
set -euo pipefail

version="${1:-0.0.0-dev}"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+([.-][0-9A-Za-z.-]+)?$ ]] || {
    echo "Invalid version: $version" >&2
    exit 1
}
root="$(cd "$(dirname "$0")/.." && pwd)"
wails_bin="${WAILS:-$(go env GOPATH)/bin/wails}"
[[ -x "$wails_bin" ]] || {
    echo "wails not found at $wails_bin. Install: go install github.com/wailsapp/wails/v2/cmd/wails@v2.17.2" >&2
    exit 1
}

cd "$root"
# Keep the build machine's paths (home folder, module cache) out of the
# published binaries.
export GOFLAGS="${GOFLAGS:+$GOFLAGS }-trimpath"
make release-amd64 release-arm64

cd "$root/gui"
"$wails_bin" build -platform darwin/universal -clean=false -trimpath

stage="$(mktemp -d)"
app="$stage/MoleLab.app"
ditto "$root/gui/build/bin/molelab.app" "$app"

# Mole payload: the router, its libraries, the command scripts and universal
# builds of the two Go tools. Layout matches a checkout, so Mole runs unchanged.
payload="$app/Contents/Resources/mole"
mkdir -p "$payload/bin"
cp "$root/mole" "$root/LICENSE" "$payload/"
ditto "$root/lib" "$payload/lib"
cp "$root"/bin/*.sh "$payload/bin/"
for tool in analyze status; do
    lipo -create -output "$payload/bin/$tool-go" \
        "$root/bin/$tool-darwin-amd64" "$root/bin/$tool-darwin-arm64"
    chmod 755 "$payload/bin/$tool-go"
done

plist="$app/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $version" "$plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $version" "$plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleName MoleLab" "$plist"

# No Developer ID: ad-hoc signature only. It keeps the bundle intact on Apple
# silicon but does not pass Gatekeeper; the download page explains the first run.
codesign --force --deep --sign - "$app"
codesign --verify --deep --strict "$app"

out="$root/gui/build/bin/MoleLab-macos-universal.zip"
ditto -c -k --keepParent "$app" "$stage/MoleLab.zip"
mv -f "$stage/MoleLab.zip" "$out"
(cd "$(dirname "$out")" && shasum -a 256 "$(basename "$out")" > "$(basename "$out").sha256")
echo "Built $out ($version)"
