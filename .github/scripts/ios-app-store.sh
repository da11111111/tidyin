#!/usr/bin/env bash
# The store build, shared by GitHub Actions and Codemagic.
# Usage: ios-app-store.sh archive|upload. Work files go to $RUNNER_TEMP.
set -euo pipefail
cd "$(dirname "$0")/../.."
work="${RUNNER_TEMP:?RUNNER_TEMP is required}"

case "${1:-}" in
  archive)
    # Minutes since 1970: always rises, whichever service sends the build.
    export TIDYIN_BUILD_NUMBER="${TIDYIN_BUILD_NUMBER:-$(($(date -u +%s) / 60))}"
    cd product
    npm ci --no-audit --no-fund
    npm run check:build
    npm exec --offline -- expo prebuild --platform ios --no-install
    (cd ios && pod install)
    (cd .. && python3 .github/scripts/ios-native-preflight.py)
    # Signed at export, so a runner never asks Apple for a certificate of its own.
    xcodebuild -workspace ios/tidyin.xcworkspace -scheme tidyin -configuration Release \
      -destination 'generic/platform=iOS' -derivedDataPath "$work/tidyin-release" \
      -archivePath "$work/tidyin.xcarchive" -quiet archive CODE_SIGNING_ALLOWED=NO
    ;;
  upload)
    umask 077
    key="$work/AuthKey.p8"
    log="$work/export.log"
    options="$work/ExportOptions.plist"
    trap 'rm -f "$key"' EXIT
    printf '%s\n' "$APP_STORE_CONNECT_PRIVATE_KEY" > "$key"
    plutil -create xml1 "$options"
    plutil -insert method -string app-store-connect "$options"
    plutil -insert destination -string upload "$options"
    plutil -insert signingStyle -string automatic "$options"
    plutil -insert teamID -string "$APPLE_TEAM_ID" "$options"
    plutil -insert manageAppVersionAndBuildNumber -bool NO "$options"
    if ! xcodebuild -exportArchive -archivePath "$work/tidyin.xcarchive" \
        -exportOptionsPlist "$options" -exportPath "$work/tidyin-export" -allowProvisioningUpdates \
        -authenticationKeyPath "$key" -authenticationKeyID "$APP_STORE_CONNECT_KEY_ID" \
        -authenticationKeyIssuerID "$APP_STORE_CONNECT_ISSUER_ID" > "$log" 2>&1; then
      # Only the errors, with certificate holders' names removed.
      grep -E '(^|[[:space:]])error:' "$log" | sed -E 's/(Apple (Distribution|Development)|iPhone Distribution): [^"(]*/\1: [name] /g' | head -20
      exit 1
    fi
    echo 'Uploaded to App Store Connect'
    ;;
  *)
    echo "Usage: $0 archive|upload" >&2
    exit 2
    ;;
esac
