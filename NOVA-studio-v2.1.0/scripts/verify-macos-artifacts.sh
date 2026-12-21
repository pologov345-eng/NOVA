#!/usr/bin/env bash
set -euo pipefail

BUNDLE_DIR="src-tauri/target/aarch64-apple-darwin/release/bundle"
if [[ ! -d "$BUNDLE_DIR" || -L "$BUNDLE_DIR" ]]; then
  echo "::error::Tauri bundle directory is missing or is a symlink: $BUNDLE_DIR"
  exit 1
fi
BUNDLE_REALPATH="$(cd "$BUNDLE_DIR" && pwd -P)"
if [[ -z "$BUNDLE_REALPATH" || ! -d "$BUNDLE_REALPATH" ]]; then
  echo "::error::Tauri bundle directory could not be resolved to a real directory"
  exit 1
fi

APP_CANDIDATES="$(find "$BUNDLE_DIR" -type d -name '*.app' -prune -print)"
DMG_CANDIDATES="$(find "$BUNDLE_DIR" -type f -name '*.dmg' -print)"
APP_COUNT="$(printf '%s\n' "$APP_CANDIDATES" | grep -c . || true)"
DMG_COUNT="$(printf '%s\n' "$DMG_CANDIDATES" | grep -c . || true)"

if [[ "$APP_COUNT" -ne 1 || "$DMG_COUNT" -ne 1 ]]; then
  echo "::error::Expected exactly one .app and one .dmg in $BUNDLE_DIR; found $APP_COUNT app bundle(s) and $DMG_COUNT installer(s)"
  exit 1
fi
APP_PATH="$(printf '%s\n' "$APP_CANDIDATES" | sed -n '1p')"
DMG_PATH="$(printf '%s\n' "$DMG_CANDIDATES" | sed -n '1p')"
if [[ ! -d "$APP_PATH" || -L "$APP_PATH" || ! -f "$DMG_PATH" || -L "$DMG_PATH" ]]; then
  echo "::error::Release app and installer must be real directories/files, not symlinks"
  exit 1
fi

app_metadata() {
  local app_path="$1"
  local contents_dir="$app_path/Contents"
  local macos_dir="$contents_dir/MacOS"
  local info_plist="$contents_dir/Info.plist"
  [[ -d "$app_path" && ! -L "$app_path" && -d "$contents_dir" && ! -L "$contents_dir" && -d "$macos_dir" && ! -L "$macos_dir" ]] || {
    echo "::error::App bundle directories must be real directories: $app_path"
    return 1
  }
  [[ -f "$info_plist" && ! -L "$info_plist" ]] || {
    echo "::error::Info.plist is missing or is a symlink in $app_path"
    return 1
  }
  local executable_name
  executable_name="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$info_plist")"
  if [[ ! "$executable_name" =~ ^[A-Za-z0-9._-]+$ || "$executable_name" == "." || "$executable_name" == ".." ]]; then
    echo "::error::Unsafe CFBundleExecutable name in $info_plist"
    return 1
  fi
  case "$executable_name" in
    ""|.|..|*/*)
      echo "::error::Unsafe CFBundleExecutable name in $info_plist"
      return 1
      ;;
  esac
  local bundle_identifier app_version app_build
  bundle_identifier="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$info_plist")"
  app_version="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$info_plist")"
  app_build="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$info_plist")"
  if [[ -z "$bundle_identifier" || ! "$bundle_identifier" =~ ^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$ || ! "$app_version" =~ ^[0-9]+(\.[0-9]+){0,2}$ || ! "$app_build" =~ ^[0-9]+(\.[0-9]+){0,2}$ ]]; then
    echo "::error::App bundle identifier, version, or build metadata is missing or invalid in $info_plist"
    return 1
  fi
  local executable_path="$macos_dir/$executable_name"
  [[ -f "$executable_path" && ! -L "$executable_path" && -x "$executable_path" ]] || {
    echo "::error::App executable is missing, not executable, or is a symlink: $executable_path"
    return 1
  }
  printf '%s\n%s\n%s\n%s\n%s\n' \
    "$executable_path" \
    "$bundle_identifier" \
    "$app_version" \
    "$app_build" \
    "$executable_name"
}

APP_META="$(app_metadata "$APP_PATH")"
EXECUTABLE_PATH="$(printf '%s\n' "$APP_META" | sed -n '1p')"
BUNDLE_ID="$(printf '%s\n' "$APP_META" | sed -n '2p')"
APP_VERSION="$(printf '%s\n' "$APP_META" | sed -n '3p')"
APP_BUILD="$(printf '%s\n' "$APP_META" | sed -n '4p')"
APP_EXECUTABLE="$(printf '%s\n' "$APP_META" | sed -n '5p')"

ARCHS="$(lipo -archs "$EXECUTABLE_PATH")"
echo "Application: $APP_PATH"
echo "Executable architectures: $ARCHS"
if ! grep -Eq '(^|[[:space:]])arm64($|[[:space:]])' <<< "$ARCHS"; then
  echo "::error::Application executable does not contain arm64"
  exit 1
fi

echo "Verifying app code signature..."
codesign --verify --deep --strict --verbose=2 "$APP_PATH"

# If any notarization credential is supplied, require the complete credential
# set and verify the actual stapled ticket rather than trusting build env alone.
NOTARIZATION_CONFIGURED=0
for variable in APPLE_ID APPLE_PASSWORD APPLE_TEAM_ID; do
  if [[ -n "${!variable:-}" ]]; then
    NOTARIZATION_CONFIGURED=1
  fi
done
if [[ "$NOTARIZATION_CONFIGURED" -eq 1 ]]; then
  if [[ -z "${APPLE_ID:-}" || -z "${APPLE_PASSWORD:-}" || -z "${APPLE_TEAM_ID:-}" || -z "${APPLE_CERTIFICATE:-}" || -z "${APPLE_SIGNING_IDENTITY:-}" || "$APPLE_SIGNING_IDENTITY" == "-" ]]; then
    echo "::error::Notarization credentials are incomplete; configure Developer ID certificate, signing identity, Apple ID, app-specific password, and team ID together"
    exit 1
  fi
  APP_SIGNATURE_AUTHORITIES="$(codesign -dv --verbose=4 "$APP_PATH" 2>&1 | grep '^Authority=' || true)"
  if ! grep -q '^Authority=Developer ID Application:' <<< "$APP_SIGNATURE_AUTHORITIES"; then
    echo "::error::Notarization requires an app signed with a Developer ID Application certificate"
    exit 1
  fi
  echo "Validating stapled notarization ticket on app..."
  xcrun stapler validate "$APP_PATH"
fi

echo "Verifying disk image: $DMG_PATH"
hdiutil verify "$DMG_PATH"

# Verify the installer actually contains the same app that was validated above.
MOUNT_DIR="$(mktemp -d "${TMPDIR:-/tmp}/nova-dmg.XXXXXX")"
MOUNTED=0
cleanup() {
  if [[ "$MOUNTED" -eq 1 ]]; then
    hdiutil detach "$MOUNT_DIR" -quiet || true
  fi
  rmdir "$MOUNT_DIR" 2>/dev/null || true
}
trap cleanup EXIT

hdiutil attach -quiet -nobrowse -readonly -mountpoint "$MOUNT_DIR" "$DMG_PATH"
MOUNTED=1
DMG_APP_CANDIDATES="$(find "$MOUNT_DIR" -type d -name '*.app' -prune -print)"
DMG_APP_COUNT="$(printf '%s\n' "$DMG_APP_CANDIDATES" | grep -c . || true)"
if [[ "$DMG_APP_COUNT" -ne 1 ]]; then
  echo "::error::The DMG must contain exactly one .app bundle; found $DMG_APP_COUNT"
  exit 1
fi
DMG_APP_PATH="$(printf '%s\n' "$DMG_APP_CANDIDATES" | sed -n '1p')"
if [[ ! -d "$DMG_APP_PATH" || -L "$DMG_APP_PATH" ]]; then
  echo "::error::The .app bundle inside the DMG must be a real directory"
  exit 1
fi

DMG_APP_META="$(app_metadata "$DMG_APP_PATH")"
DMG_EXECUTABLE_PATH="$(printf '%s\n' "$DMG_APP_META" | sed -n '1p')"
DMG_BUNDLE_ID="$(printf '%s\n' "$DMG_APP_META" | sed -n '2p')"
DMG_VERSION="$(printf '%s\n' "$DMG_APP_META" | sed -n '3p')"
DMG_BUILD="$(printf '%s\n' "$DMG_APP_META" | sed -n '4p')"
DMG_EXECUTABLE="$(printf '%s\n' "$DMG_APP_META" | sed -n '5p')"
if [[ "$DMG_BUNDLE_ID" != "$BUNDLE_ID" || "$DMG_VERSION" != "$APP_VERSION" || "$DMG_BUILD" != "$APP_BUILD" || "$DMG_EXECUTABLE" != "$APP_EXECUTABLE" ]]; then
  echo "::error::DMG app identity or version metadata differs from the validated build"
  exit 1
fi

BUILT_HASH="$(shasum -a 256 "$EXECUTABLE_PATH" | awk '{print $1}')"
DMG_HASH="$(shasum -a 256 "$DMG_EXECUTABLE_PATH" | awk '{print $1}')"
if [[ "$BUILT_HASH" != "$DMG_HASH" ]]; then
  echo "::error::The executable inside the DMG differs from the validated .app"
  exit 1
fi

DMG_ARCHS="$(lipo -archs "$DMG_EXECUTABLE_PATH")"
if ! grep -Eq '(^|[[:space:]])arm64($|[[:space:]])' <<< "$DMG_ARCHS"; then
  echo "::error::The app inside the DMG does not contain arm64"
  exit 1
fi
codesign --verify --deep --strict --verbose=2 "$DMG_APP_PATH"
if [[ "$NOTARIZATION_CONFIGURED" -eq 1 ]]; then
  echo "Validating stapled notarization ticket on DMG-contained app and installer..."
  xcrun stapler validate "$DMG_APP_PATH"
  xcrun stapler validate "$DMG_PATH"
fi

# A validly signed replacement app is not necessarily the app that was built.
# Compare the signing identity and CodeDirectory hash as well as the executable.
signature_identity() {
  codesign -dv --verbose=4 "$1" 2>&1 |
    awk '/^(Identifier|TeamIdentifier|CDHash|Authority)=/ { print }'
}
BUILT_SIGNATURE="$(signature_identity "$APP_PATH")"
DMG_SIGNATURE="$(signature_identity "$DMG_APP_PATH")"
if [[ -z "$BUILT_SIGNATURE" || "$BUILT_SIGNATURE" != "$DMG_SIGNATURE" ]]; then
  echo "::error::The app inside the DMG has a different or unverifiable code-signing identity"
  exit 1
fi

hdiutil detach "$MOUNT_DIR" -quiet
MOUNTED=0

echo "NOVA macOS app and installer validation passed."
