#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd "$(dirname "$0")" && pwd)
package_script="$script_dir/package-ios-device-ipa.sh"
tmp=$(mktemp -d "${TMPDIR:-/tmp}/tidyin-ipa-test.XXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
app="$tmp/Test App.app"
mkdir -p "$app"
touch "$app/Info.plist" "$app/tidyin"

# Override macOS tools in a child shell only. This also exercises paths with spaces.
cat > "$tmp/mock-tools.sh" <<'EOF'
function /usr/libexec/PlistBuddy {
  case "$2" in
    'Print :CFBundleSupportedPlatforms:0') echo "${MOCK_PLATFORM:-iPhoneOS}" ;;
    'Print :CFBundleIdentifier') echo "${MOCK_ID:-local.tidyin.app}" ;;
    'Print :CFBundleExecutable') echo tidyin ;;
    'Print :CFBundleURLTypes') echo "${MOCK_SCHEME:-exp+tidyin}" ;;
    *) return 1 ;;
  esac
}
function lipo {
  [[ $# == 3 && -f "$1" && "$2" == -verify_arch && "$3" == arm64 && -z "${MOCK_BAD_ARCH:-}" ]]
}
function ditto {
  if [[ "$1" == --norsrc ]]; then
    cp -R "$2" "$3"
  elif [[ "$1" == -c ]]; then
    printf 'fixture archive' > "${!#}"
  else
    return 1
  fi
}
function unzip {
  [[ -f "$2" ]] || return 1
  case "$1" in
    -tq) return 0 ;;
    -Z1)
      echo 'Payload/tidyin.app/Info.plist'
      [[ -n "${MOCK_MISSING_EXECUTABLE:-}" ]] || echo 'Payload/tidyin.app/tidyin'
      ;;
    *) return 1 ;;
  esac
}
EOF

run_mock() {
  BASH_ENV="$tmp/mock-tools.sh" bash "$package_script" "$app" "$tmp/result.ipa" > "$tmp/output.log" 2>&1
}
expect_failure() {
  if run_mock; then echo "Expected failure: $1" >&2; exit 1; fi
  grep -F "$1" "$tmp/output.log" >/dev/null || { cat "$tmp/output.log" >&2; exit 1; }
  [[ ! -e "$tmp/result.ipa" ]] || { echo 'Unexpected output after failure' >&2; exit 1; }
}

run_mock || { cat "$tmp/output.log" >&2; exit 1; }
[[ -f "$tmp/result.ipa" ]]
rm -- "$tmp/result.ipa"
export MOCK_BAD_ARCH=1
expect_failure 'App executable does not contain arm64'
unset MOCK_BAD_ARCH
export MOCK_PLATFORM=iPhoneSimulator
expect_failure 'Expected an iPhoneOS device build'
unset MOCK_PLATFORM
export MOCK_ID=wrong
expect_failure 'Unexpected bundle identifier'
unset MOCK_ID
export MOCK_SCHEME=wrong
expect_failure 'Expo development client URL scheme is missing'
unset MOCK_SCHEME
touch "$app/embedded.mobileprovision"
expect_failure 'Unexpected provisioning profile'
rm -- "$app/embedded.mobileprovision"
export MOCK_MISSING_EXECUTABLE=1
expect_failure 'IPA is missing its executable'
unset MOCK_MISSING_EXECUTABLE
printf 'existing' > "$tmp/result.ipa"
if run_mock; then echo 'Expected existing output to be preserved' >&2; exit 1; fi
[[ "$(cat "$tmp/result.ipa")" == existing ]]
rm -- "$tmp/result.ipa"
echo 'IPA packaging mock tests passed'

# On macOS, also exercise the real Apple tools with a tiny arm64 object file.
if [[ "$(uname -s)" == Darwin ]]; then
  if ! xcrun --sdk iphoneos --show-sdk-path >/dev/null 2>&1; then
    [[ -z "${CI:-}" ]] && { echo 'iPhoneOS SDK unavailable; native smoke test skipped'; exit 0; }
    echo 'iPhoneOS SDK required for native smoke test' >&2; exit 1
  fi
  cat > "$app/Info.plist" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleSupportedPlatforms</key><array><string>iPhoneOS</string></array>
<key>CFBundleIdentifier</key><string>local.tidyin.app</string>
<key>CFBundleExecutable</key><string>tidyin</string>
<key>CFBundleURLTypes</key><array><dict><key>CFBundleURLSchemes</key><array><string>exp+tidyin</string></array></dict></array>
</dict></plist>
EOF
  printf 'int tidyin_fixture(void) { return 0; }\n' | xcrun --sdk iphoneos clang -arch arm64 -x c -c - -o "$app/tidyin"
  bash "$package_script" "$app" "$tmp/native.ipa"
  unzip -tq "$tmp/native.ipa"
  echo 'Native IPA packaging smoke test passed'
fi
