#!/usr/bin/env bash
# Build dist/led-wall-release.zip for a GitHub Release:
#   install.cmd + led-wall-setup.exe (compiled TS setup app) + led-wall-setup
#   (bash, kept as readable fallback source) + obs templates/tools/test media + VERSION
# Run from Git Bash after tagging:  bash obs/tools/package_release.sh [version]
# (--no-mingit accepted for compatibility; PortableGit is no longer bundled.)
set -eu
cd "$(dirname "$0")/../.."
ROOT="$(pwd)"
VERSION="${1:-$(tr -d ' \r\n' < VERSION)}"
if [[ "${1:-}" == --no-mingit || "${2:-}" == --no-mingit ]]; then SKIP_MINGIT=1; else SKIP_MINGIT=0; fi

STAGE="$ROOT/release-staging/led-wall-release"
rm -rf "$ROOT/release-staging"
rm -f "$ROOT/dist/led-wall-release.zip"  # keep cached PortableGit.7z.exe in dist/
mkdir -p "$STAGE/obs/tools" "$STAGE/obs/test_media" "$ROOT/dist"

cp install.cmd led-wall-setup VERSION "$STAGE/"

# Compile the TS setup app (contains the EDID generator) so fresh laptops need no Bun/bash.
BUN_BIN=""
command -v bun >/dev/null 2>&1 && BUN_BIN="bun"
[[ -z "$BUN_BIN" && -x "$HOME/.bun/bin/bun.exe" ]] && BUN_BIN="$HOME/.bun/bin/bun.exe"
if [[ -n "$BUN_BIN" ]]; then
  echo "Compiling led-wall-setup.exe (AOT + trim)..."
  "$BUN_BIN" compile --trim setup/main.ts --outfile "$STAGE/led-wall-setup.exe"
else
  echo "ERROR: bun not found - cannot compile led-wall-setup.exe" >&2; exit 1
fi
echo "$VERSION" > "$STAGE/VERSION"
cp obs/profile_LED_Wall_2304x512_basic.ini "$STAGE/obs/"
cp obs/LED_18x2_2304x512_RGB_v3_fixed.json "$STAGE/obs/"
cp obs/tools/apply_edid_timings.ps1 obs/tools/reset_edid_override.ps1 \
   obs/tools/edid_override.ts obs/tools/package_release.sh "$STAGE/obs/tools/"
for f in obs/test_media/*.mp4 obs/test_media/*.png obs/test_media/*.jpg; do
  [[ -f "$f" ]] && cp "$f" "$STAGE/obs/test_media/" || true
done


echo "Zipping..."
powershell.exe -NoProfile -Command \
  "Compress-Archive -Path '$(cygpath -w "$STAGE")\*' -DestinationPath '$(cygpath -w "$ROOT/dist/led-wall-release.zip")' -Force"
ls -lh "$ROOT/dist/led-wall-release.zip"
echo "Done: dist/led-wall-release.zip (version $VERSION)"
echo "Publish with:  gh release create v$VERSION dist/led-wall-release.zip --title \"LED Wall v$VERSION\""