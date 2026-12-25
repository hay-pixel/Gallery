#!/usr/bin/env bash
# Run from apps/gallery on a trusted build machine. Exclude LiteRT native module only
# for hosted clients; retain its sources and restore autolink metadata on exit.
set -euo pipefail
case "${EXPO_PUBLIC_GALLERY_PROFILE:-}" in hosted-test|production) ;; *) echo "Expected hosted-test or production profile" >&2; exit 2;; esac
module=modules/gallery-edge-litert/expo-module.config.json
[[ -f "$module" ]] || { echo "Missing native module metadata" >&2; exit 1; }
tmp="$(mktemp -d)"
trap 'mv -- "$tmp/expo-module.config.json" "$module"; rm -f "$tmp/modules.json"; rmdir "$tmp"' EXIT
mv -- "$module" "$tmp/expo-module.config.json"
CI=1 pnpm exec expo prebuild --platform android --no-install --clean
pnpm exec expo-modules-autolinking resolve --platform android --json > "$tmp/modules.json"
# Do not permit LiteRT in the server-only APK; Expo 54 cannot consume its Kotlin 2.4 metadata.
jq -e 'all(.modules[].projects[]?.modules[]?; . != "com.ollamabinsaden.gallery.edge.GalleryEdgeLiteRTModule")' "$tmp/modules.json"
rm "$tmp/modules.json"
grep -F 'cleartextTrafficPermitted="false"' android/app/src/main/res/xml/network_security_config.xml
if grep -F 'cleartextTrafficPermitted="true"' android/app/src/main/res/xml/network_security_config.xml; then echo "Unexpected cleartext access" >&2; exit 1; fi
(cd android && NODE_ENV=production ./gradlew :app:assembleRelease --no-daemon --max-workers=2 -PreactNativeArchitectures=arm64-v8a)
