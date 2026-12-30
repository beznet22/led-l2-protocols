#!/usr/bin/env bash
# Build dist/led-wall-release.zip for a GitHub Release:
#   install.cmd + led-wall-setup (extensionless) + obs templates/tools/test media
#   + MinGit bash (downloaded unless --no-mingit) + VERSION
# Run from Git Bash after tagging:  bash obs/tools/package_release.sh [version] [--no-mingit]
set -eu
cd "$(dirname "$0")/../.."
ROOT="$(pwd)"
VERSION="${1:-$(tr -d ' \r\n' < VERSION)}"
if [[ "${1:-}" == --no-mingit || "${2:-}" == --no-mingit ]]; then SKIP_MINGIT=1; else SKIP_MINGIT=0; fi

STAGE="$ROOT/release-staging/led-wall-release"
rm -rf "$ROOT/release-staging"
rm -f "$ROOT/dist/led-wall-release.zip"  # keep cached MinGit.zip in dist/
mkdir -p "$STAGE/obs/tools" "$STAGE/obs/test_media" "$ROOT/dist"

cp install.cmd led-wall-setup VERSION "$STAGE/"

# Compile the EDID generator to a standalone exe so fresh laptops need no Bun.
BUN_BIN=""
command -v bun >/dev/null 2>&1 && BUN_BIN="bun"
[[ -z "$BUN_BIN" && -x "$HOME/.bun/bin/bun.exe" ]] && BUN_BIN="$HOME/.bun/bin/bun.exe"
if [[ -n "$BUN_BIN" ]]; then
  mkdir -p "$STAGE/tools"
  echo "Compiling edid-override.exe..."
  "$BUN_BIN" build --compile obs/tools/edid_override.ts --outfile "$STAGE/tools/edid-override.exe"
else
  echo "WARN: bun not found - release zip will NOT contain edid-override.exe (EDID step then needs Bun on the laptop)" >&2
fi
echo "$VERSION" > "$STAGE/VERSION"
cp obs/profile_LED_Wall_2304x512_basic.ini "$STAGE/obs/"
cp obs/LED_18x2_2304x512_RGB_v3_fixed.json "$STAGE/obs/"
cp obs/tools/apply_edid_timings.ps1 obs/tools/reset_edid_override.ps1 \
   obs/tools/edid_override.ts obs/tools/package_release.sh "$STAGE/obs/tools/"
for f in obs/test_media/*.mp4 obs/test_media/*.png obs/test_media/*.jpg; do
  [[ -f "$f" ]] && cp "$f" "$STAGE/obs/test_media/" || true
done

if [[ $SKIP_MINGIT -eq 0 ]]; then
  if [[ ! -f "$ROOT/dist/MinGit.zip" ]]; then
    echo "Resolving latest MinGit release..."
    api="$(curl -fsSL https://api.github.com/repos/git-for-windows/git/releases/latest)"
    url="$(printf '%s' "$api" | tr ',' '\n' | sed -n 's/.*"browser_download_url": *"\([^"]*MinGit[^"]*64-bit\.zip\)".*/\1/p' | head -1)"
    [[ -n "$url" ]] || { echo "Could not resolve MinGit URL; rebuild with --no-mingit" >&2; exit 1; }
    echo "Downloading $url"
    curl -L --fail -o "$ROOT/dist/MinGit.zip" "$url"
  fi
  mkdir -p "$STAGE/mingit"
  # bsdtar at System32 reads zip archives; Git Bash's own GNU tar.exe does not.
  if [[ -x "/c/Windows/System32/tar.exe" ]]; then
    /c/Windows/System32/tar.exe -xf "$(cygpath -w "$ROOT/dist/MinGit.zip")" -C "$(cygpath -w "$STAGE/mingit")"
  elif command -v unzip >/dev/null 2>&1; then
    unzip -o -q "$ROOT/dist/MinGit.zip" -d "$STAGE/mingit"
  else
    tar -xf "$ROOT/dist/MinGit.zip" -C "$STAGE/mingit"
  fi
  echo "MinGit bundled."
fi

echo "Zipping..."
powershell.exe -NoProfile -Command \
  "Compress-Archive -Path '$(cygpath -w "$STAGE")\*' -DestinationPath '$(cygpath -w "$ROOT/dist/led-wall-release.zip")' -Force"
ls -lh "$ROOT/dist/led-wall-release.zip"
echo "Done: dist/led-wall-release.zip (version $VERSION)"
echo "Publish with:  gh release create v$VERSION dist/led-wall-release.zip --title \"LED Wall v$VERSION\""
