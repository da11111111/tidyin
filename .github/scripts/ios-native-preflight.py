"""Run checks requiring the installed Apple SDK after CocoaPods resolution."""
import json
from pathlib import Path
import plistlib
import re
import subprocess
import tempfile
import time

root = Path.cwd()
product = root / "product"
ios = product / "ios"
modules = product / "modules"
manifest = json.loads((product / "native-podspecs/sources.json").read_text())


def run(label, command, cwd=root, quiet=False):
    started = time.monotonic()
    print(f"[native-preflight] {label}", flush=True)
    result = subprocess.run(command, cwd=cwd, text=True, stdout=subprocess.PIPE if quiet else None,
                            stderr=subprocess.STDOUT if quiet else None)
    print(f"[native-preflight] {label} {time.monotonic() - started:.1f}s", flush=True)
    if result.returncode:
        if quiet:
            print("\n".join(result.stdout.splitlines()[-40:]))
        raise SystemExit(result.returncode)


lock = (ios / "Podfile.lock").read_text()
pod_section = lock.split("\nDEPENDENCIES:", 1)[0]
for pod in manifest["cocoapods"] + manifest["npmPods"]:
    name, version = pod["name"], pod["version"]
    if not re.search(r"^  - " + re.escape(name) + r" \(" + re.escape(version) + r"\)(?::|\s*$)", pod_section, re.M):
        raise SystemExit(f"[native-preflight] 解決された Pod 版が不一致です {name} {version}")

swift = sorted(str(file) for file in modules.rglob("*.swift"))
run("Swift 構文", ["xcrun", "swiftc", "-frontend", "-parse", *swift])
with tempfile.TemporaryDirectory(prefix="tidyin-ad-day-") as folder:
    test = str(Path(folder) / "ad-day-tests")
    run("広告表示日の単体試験をコンパイル", ["xcrun", "swiftc",
        str(modules / "tidyin-files/ios/AdImpressionDay.swift"),
        str(product / "scripts/ios-ad-impression-day-tests.swift"), "-o", test])
    run("広告表示日の単体試験", [test])
sdk = subprocess.check_output(["xcrun", "--sdk", "iphoneos", "--show-sdk-path"], text=True).strip()
run("StoreKit API", ["xcrun", "swiftc", "-typecheck", "-target", "arm64-apple-ios16.4",
                     "-sdk", sdk, str(product / "scripts/ios-api-probe.swift")])


def device_framework_parent(name):
    matches = list((ios / "Pods").rglob(name + ".xcframework"))
    if len(matches) != 1:
        raise SystemExit(f"[native-preflight] {name} XCFramework を一意に特定できません")
    framework = matches[0]
    with (framework / "Info.plist").open("rb") as stream:
        libraries = plistlib.load(stream)["AvailableLibraries"]
    device = [library for library in libraries if library.get("SupportedPlatform") == "ios"
              and not library.get("SupportedPlatformVariant")
              and "arm64" in library.get("SupportedArchitectures", [])]
    if len(device) != 1:
        raise SystemExit(f"[native-preflight] {name} の iOS arm64 スライスが不明です")
    parent = framework / device[0]["LibraryIdentifier"]
    if not (parent / device[0]["LibraryPath"]).exists():
        raise SystemExit(f"[native-preflight] {name} のフレームワークが見つかりません")
    return str(parent)


# AdMob only: restore with the pods in TidyinFiles.podspec.
# ad_frameworks = ["AppLovinSDK", "UnityAds", "UnityCoherenceLib"]
# framework_flags = [flag for name in ad_frameworks for flag in ("-F", device_framework_parent(name))]
# run("広告 SDK のプライバシー API", ["xcrun", "swiftc", "-typecheck", "-swift-version", "5",
#      "-target", "arm64-apple-ios16.4", "-sdk", sdk, *framework_flags,
#      str(modules / "tidyin-files/ios/AdMediationPrivacy.swift")])
bridge = modules / "tidyin-files/ios/engines/TidyinRARBridge.cpp"
run("C++ ブリッジ構文", ["xcrun", "--sdk", "iphoneos", "clang++", "-target", "arm64-apple-ios16.4",
                          "-isysroot", sdk, "-std=c++17", "-DRARDLL=1", "-D_FILE_OFFSET_BITS=64",
                          "-D_LARGEFILE_SOURCE=1", "-I", str(ios / "Pods/TidyinUnRAR"),
                          "-fsyntax-only", str(bridge)])
run("Xcode ビルド設定", ["xcodebuild", "-showBuildSettings", "-workspace", "tidyin.xcworkspace",
                          "-scheme", "tidyin", "-destination", "generic/platform=iOS"], cwd=ios, quiet=True)
