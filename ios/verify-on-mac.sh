#!/bin/bash
set -euo pipefail

if [[ "$(uname -s)" != Darwin ]]; then
    printf '%s\n' 'This build requires macOS with the full Xcode installation.' >&2
    exit 69
fi
if ! command -v xcodegen >/dev/null; then
    printf '%s\n' 'XcodeGen 2.42.0 is required.' >&2
    exit 69
fi

mode="${1:-build}"
case "$mode" in
    build|test|device-build) ;;
    *)
        printf '%s\n' 'Usage: bash verify-on-mac.sh [build|test <simulator-UDID>|device-build]' >&2
        exit 64
        ;;
esac

cd "$(dirname "$0")"
xcodebuild -version
xcodegen --version
xcodegen generate --spec project.yml

command=(xcodebuild -project TidyinProbe.xcodeproj -scheme TidyinProbe
         -configuration Debug -derivedDataPath "${TIDYIN_DERIVED_DATA:-$PWD/.derived-data}")
case "$mode" in
    build)
        "${command[@]}" -destination 'generic/platform=iOS Simulator' build CODE_SIGNING_ALLOWED=NO
        ;;
    test)
        if [[ -z "${2:-}" ]]; then
            xcrun simctl list devices available
            printf '%s\n' 'Pass an available simulator UDID as the second argument.' >&2
            exit 64
        fi
        "${command[@]}" -destination "platform=iOS Simulator,id=$2" test CODE_SIGNING_ALLOWED=NO
        ;;
    device-build)
        "${command[@]}" -destination 'generic/platform=iOS' build CODE_SIGNING_ALLOWED=NO
        ;;
esac
