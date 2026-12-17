#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 2 ]]; then
  echo 'Usage: package-ios-device-ipa.sh <device.app> <output.ipa>' >&2
  exit 2
fi

app=$1
output=$2
plist="$app/Info.plist"
buddy=/usr/libexec/PlistBuddy
[[ -f "$plist" && ! -e "$output" ]] || { echo 'Missing app or output already exists' >&2; exit 1; }
[[ "$("$buddy" -c 'Print :CFBundleSupportedPlatforms:0' "$plist")" == iPhoneOS ]] || {
  echo 'Expected an iPhoneOS device build' >&2; exit 1;
}
[[ "$("$buddy" -c 'Print :CFBundleIdentifier' "$plist")" == local.tidyin.app ]] || {
  echo 'Unexpected bundle identifier' >&2; exit 1;
}
executable=$("$buddy" -c 'Print :CFBundleExecutable' "$plist")
[[ -n "$executable" && "$executable" != */* && -f "$app/$executable" ]] || {
  echo 'Missing app executable' >&2; exit 1;
}
lipo -verify_arch arm64 "$app/$executable"
"$buddy" -c 'Print :CFBundleURLTypes' "$plist" | grep -F 'exp+tidyin' >/dev/null || {
  echo 'Expo development client URL scheme is missing' >&2; exit 1;
}
[[ ! -e "$app/embedded.mobileprovision" ]] || { echo 'Unexpected provisioning profile' >&2; exit 1; }

stage=$(mktemp -d "${TMPDIR:-/tmp}/tidyin-ipa.XXXXXX")
trap 'rm -rf -- "$stage"' EXIT
mkdir -p "$stage/Payload" "$(dirname "$output")"
ditto --norsrc "$app" "$stage/Payload/tidyin.app"
(cd "$stage" && ditto -c -k --norsrc --keepParent Payload "$stage/tidyin.ipa")
unzip -tq "$stage/tidyin.ipa"
unzip -Z1 "$stage/tidyin.ipa" > "$stage/entries.txt"
grep -Fx "Payload/tidyin.app/Info.plist" "$stage/entries.txt" >/dev/null
grep -Fx "Payload/tidyin.app/$executable" "$stage/entries.txt" >/dev/null
mv "$stage/tidyin.ipa" "$output"
echo "Unsigned development IPA: $output"
