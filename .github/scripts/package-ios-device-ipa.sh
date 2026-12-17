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

fail() { echo "$1" >&2; exit 1; }
read_plist() { "$buddy" -c "Print :$1" "$plist"; }

validate_app() {
  [[ -f "$plist" && ! -e "$output" ]] || fail 'Missing app or output already exists'
  [[ "$(read_plist CFBundleSupportedPlatforms:0)" == iPhoneOS ]] || fail 'Expected an iPhoneOS device build'
  [[ "$(read_plist CFBundleIdentifier)" == local.tidyin.app ]] || fail 'Unexpected bundle identifier'
  executable=$(read_plist CFBundleExecutable)
  [[ -n "$executable" && "$executable" != */* && -f "$app/$executable" ]] || fail 'Missing app executable'

  # Put the input file first. Apple lipo treats arguments following -verify_arch as architectures.
  lipo "$app/$executable" -verify_arch arm64 || fail 'App executable does not contain arm64'
  read_plist CFBundleURLTypes | grep -F 'exp+tidyin' >/dev/null || fail 'Expo development client URL scheme is missing'
  [[ ! -e "$app/embedded.mobileprovision" ]] || fail 'Unexpected provisioning profile'
}

create_archive() {
  mkdir -p "$stage/Payload" "$(dirname "$output")"
  ditto --norsrc "$app" "$stage/Payload/tidyin.app"
  (cd "$stage" && ditto -c -k --norsrc --keepParent Payload "$stage/tidyin.ipa")
}

verify_archive() {
  unzip -tq "$stage/tidyin.ipa"
  unzip -Z1 "$stage/tidyin.ipa" > "$stage/entries.txt"
  grep -Fx 'Payload/tidyin.app/Info.plist' "$stage/entries.txt" >/dev/null || fail 'IPA is missing Info.plist'
  grep -Fx "Payload/tidyin.app/$executable" "$stage/entries.txt" >/dev/null || fail 'IPA is missing its executable'
}

validate_app
stage=$(mktemp -d "${TMPDIR:-/tmp}/tidyin-ipa.XXXXXX")
trap 'rm -rf -- "$stage"' EXIT
create_archive
verify_archive
mv "$stage/tidyin.ipa" "$output"
echo "Unsigned development IPA: $output"
