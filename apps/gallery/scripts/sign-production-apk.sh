#!/usr/bin/env bash
# Re-sign the generated Expo release APK with the operator's real key.
# Secrets are passed via environment (never Expo public variables).
set -euo pipefail
: "${GALLERY_KEYSTORE_B64:?Set the existing release keystore in protected CI secrets}"
: "${GALLERY_KEYSTORE_PASSWORD:?}"
: "${GALLERY_KEY_ALIAS:?}"
: "${GALLERY_KEY_PASSWORD:?}"
: "${GALLERY_SIGNER_SHA256:?Expected release certificate SHA-256}"
: "${EXPO_PUBLIC_API_BASE_URL:?}"
[[ "${EXPO_PUBLIC_GALLERY_PROFILE:-}" == production ]]
tools="${ANDROID_HOME:?}/build-tools/36.0.0"
src=android/app/build/outputs/apk/release/app-release.apk
dir=release-artifacts
mkdir -p "$dir"
key="$(mktemp)"; chmod 600 "$key"; trap 'rm -f "$key"' EXIT
printf '%s' "$GALLERY_KEYSTORE_B64" | base64 -d > "$key"
apk="$dir/gallery-1.2.0-arm64.apk"
"$tools/apksigner" sign --ks "$key" --ks-key-alias "$GALLERY_KEY_ALIAS" --ks-pass env:GALLERY_KEYSTORE_PASSWORD --key-pass env:GALLERY_KEY_PASSWORD --out "$apk" "$src"
"$tools/apksigner" verify --verbose --print-certs "$apk" > "$dir/signature.txt"
actual="$(sed -n 's/^Signer #1 certificate SHA-256 digest: //p' "$dir/signature.txt" | tr -d ':' | tr 'A-F' 'a-f')"
expected="$(printf '%s' "$GALLERY_SIGNER_SHA256" | tr -d ':' | tr 'A-F' 'a-f')"
[[ "$actual" =~ ^[a-f0-9]{64}$ && "$actual" == "$expected" ]]
"$tools/aapt" dump badging "$apk" > "$dir/manifest.txt"
grep -F "package: name='com.ollamabinsaden.gallery' versionCode='9' versionName='1.2.0'" "$dir/manifest.txt"
unzip -Z1 "$apk" > "$dir/entries.txt"
grep -Fx 'assets/index.android.bundle' "$dir/entries.txt"
if grep -iE 'litertlm.*\.so$' "$dir/entries.txt"; then echo "Unexpected local inference library" >&2; exit 1; fi
test "$(awk -F/ '/^lib\// { print $2 }' "$dir/entries.txt" | sort -u)" = arm64-v8a
unzip -p "$apk" assets/index.android.bundle | strings > "$dir/bundle-strings.tmp"
grep -F "$EXPO_PUBLIC_API_BASE_URL" "$dir/bundle-strings.tmp" >/dev/null
if grep -qE 'mysql://[^ ]+:[^ ]+@|gallery_local_secret' "$dir/bundle-strings.tmp"; then echo "Unexpected bundled credential" >&2; exit 1; fi
rm "$dir/bundle-strings.tmp"
(cd "$dir" && sha256sum "$(basename "$apk")" > SHA256SUMS)
