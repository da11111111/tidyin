"""Create exact cache keys and enforce a conservative repository storage budget."""
import hashlib
import inspect
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time


def command(*args):
    return subprocess.check_output(args, text=True).strip()


def digest(*values):
    return hashlib.sha256("\0".join(values).encode()).hexdigest()


def output(name, value):
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as stream:
        print(f"{name}={value}", file=stream)


def multiline_output(name, value):
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as stream:
        print(f"{name}<<TIDYIN_PATHS\n{value}\nTIDYIN_PATHS", file=stream)


def file_fingerprint(paths):
    result = hashlib.sha256()
    for path in sorted(set(paths), key=lambda item: item.as_posix()):
        result.update(path.as_posix().encode() + b"\0")
        result.update(hashlib.sha256(path.read_bytes()).digest())
    return result.hexdigest()


NON_BUILD_STEPS = {
    "Record runner resources and bounded disk probe", "Test iOS build diagnostics",
    "Calculate exact cache keys", "Restore npm download cache", "Restore CocoaPods download cache",
    "Check npm cache storage budget", "Save npm download cache",
    "Check CocoaPods cache storage budget", "Save CocoaPods download cache",
    "Verify installed pods and calculate native cache keys",
    "Restore device native dependencies", "Check device native cache storage budget",
    "Save device native dependencies", "Restore simulator native dependencies",
    "Check simulator native cache storage budget", "Save simulator native dependencies",
    "Summarize build timings", "Summarize tests", "Upload simulator screenshot and test evidence",
    "Upload the compile log",
}


def build_settings_fingerprint(workflow):
    """Keep build steps and global settings, excluding explicitly listed reporting/cache steps."""
    parts = re.split(r"(?m)^      - name: ([^\r\n]+)\r?\n", workflow)
    retained = [parts[0]]
    for name, body in zip(parts[1::2], parts[2::2]):
        if name not in NON_BUILD_STEPS:
            retained.extend((name, body))
    # Include key-generation code, so changes to the cache contract invalidate old entries.
    contract = (digest, file_fingerprint, pod_definitions, generated_inputs_digest,
                keys, installed_pod_lock, derived, cache_paths, normalize_dependency_times)
    return digest(*retained, *(inspect.getsource(function) for function in contract))


def pod_definitions(root):
    """Inputs to pod resolution, excluding ordinary app and test sources."""
    required = [root / name for name in ("package.json", "package-lock.json", "app.json", "app.config.js")]
    for pattern in ("**/*.podspec", "**/expo-module.config.json", "**/package.json"):
        required.extend((root / "modules").glob(pattern))
    return file_fingerprint(required)


def generated_inputs_digest(root):
    """Hash native inputs and symlink names without following external directories."""
    root = Path(root)
    if not root.is_dir():
        raise RuntimeError(f"Missing generated iOS project: {root}")
    result = hashlib.sha256()
    for directory, dirs, files in os.walk(root, followlinks=False):
        if Path(directory) == root:
            # Expo may generate fresh app project IDs on every prebuild. Pod projects
            # remain included, and app build products are never restored.
            dirs[:] = [name for name in dirs if not name.endswith((".xcodeproj", ".xcworkspace"))]
        dirs.sort()
        files.sort()
        for name in sorted(files + [name for name in dirs if (Path(directory) / name).is_symlink()]):
            path = Path(directory) / name
            result.update(path.relative_to(root).as_posix().encode() + b"\0")
            if path.is_symlink():
                result.update(b"link\0" + os.readlink(path).encode() + b"\0")
                continue
            result.update(b"file\0")
            with path.open("rb") as stream:
                for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                    result.update(chunk)
            result.update(b"\0")
    return result.hexdigest()


def keys():
    lock = Path("product/package-lock.json").read_text(encoding="utf-8")
    toolchain = digest(
        command("xcodebuild", "-version"),
        command("xcrun", "--sdk", "iphonesimulator", "--show-sdk-build-version"),
        command("xcrun", "--sdk", "iphoneos", "--show-sdk-build-version"),
        command("xcode-select", "-p"),
        command("sw_vers", "-buildVersion"),
        command("uname", "-m"),
        command("node", "--version"),
        command("npm", "--version"),
        command("pod", "--version"),
        command("ruby", "--version"),
        os.environ.get("ImageVersion", ""),
        os.environ["GITHUB_WORKSPACE"],
        os.environ["RUNNER_TEMP"],
        *(os.environ.get(name, "") for name in (
            "TIDYIN_DEVICE_DEV_BUILD", "TIDYIN_ADS_APPROVED", "TIDYIN_ADS_TEST",
            "TIDYIN_ADMOB_APP_ID", "TIDYIN_ADMOB_INTERSTITIAL_ID")),
    )
    definitions = pod_definitions(Path("product"))
    # Build settings and cache implementation are part of the native cache contract.
    settings = build_settings_fingerprint(Path(".github/workflows/ios-build.yml").read_text(encoding="utf-8"))
    output("npm", "ios-npm-v1-" + digest(sys.platform, command("uname", "-m"),
                                         command("node", "--version"), lock))
    output("pods", "ios-pods-v3-" + digest(toolchain, definitions))
    output("base", digest(toolchain, definitions, settings))


def installed_pod_lock():
    lock = Path("product/ios/Podfile.lock").read_text(encoding="utf-8")
    manifest = Path("product/ios/Pods/Manifest.lock").read_text(encoding="utf-8")
    if lock != manifest:
        raise RuntimeError("Pod lock and installed manifest differ")
    return lock


def derived(base, lock, generated, destination):
    return f"ios-{destination}-external-v4-" + digest(base, lock, generated, destination,
                                                   "Debug" if destination == "device" else "Release")


def native_keys(base):
    # Hash once for both destinations. Cache entries never contain the app product.
    lock = installed_pod_lock()
    start = time.monotonic()
    generated = generated_inputs_digest("product/ios")
    print(f"Native input fingerprint calculated in {time.monotonic() - start:.1f}s")
    for destination in ("device", "simulator"):
        output(destination, derived(base, lock, generated, destination))
        root = Path(os.environ["RUNNER_TEMP"]) / (
            "tidyin-product" if destination == "device" else "tidyin-product-simulator")
        configuration = "Debug-iphoneos" if destination == "device" else "Release-iphonesimulator"
        multiline_output(destination + "_paths", "\n".join(cache_paths(root, configuration)))


def cache_paths(root, configuration):
    """Cache external Pod outputs only. Local targets always compile from source."""
    root = Path(root)
    pods = root / "Build/Intermediates.noindex/Pods.build"
    products = root / "Build/Products" / configuration
    paths = [str(pods), str(root / "Build/Intermediates.noindex/XCBuildData"),
             str(root / "Build/Intermediates.noindex/ExplicitPrecompiledModules"),
             str(root / "Build/Intermediates.noindex/PrecompiledHeaders"),
             str(products), str(root / "ModuleCache.noindex"), str(root / "SDKStatCaches.noindex")]
    for parent, patterns in (
        (pods, ("Tidyin*", "tidyin*", "Pods*")),
        (products, ("Tidyin*", "tidyin*", "libTidyin*", "libtidyin*", "Pods*", "libPods*",
                    "*.app", "*.appex", "*.xctest")),
    ):
        for pattern in patterns:
            paths.extend((f"!{parent}/{pattern}", f"!{parent}/{pattern}/**"))
    for pattern in ("Tidyin*", "tidyin*", "libTidyin*", "libtidyin*", "Pods*", "libPods*",
                    "*.app", "*.appex", "*.xctest"):
        paths.extend((f"!{products}/**/{pattern}", f"!{products}/**/{pattern}/**"))
    return paths


def normalize_dependency_times(roots):
    """Give reproducible dependency inputs stable mtimes for Xcode's build database.

    The cache key covers the installed lock and generated iOS inputs. First-party
    sources are outside these roots and their build products are never cached.
    """
    start = time.monotonic()
    count = 0
    timestamp = 946684800
    for root in map(Path, roots):
        if not root.is_dir():
            continue
        for directory, _, files in os.walk(root, followlinks=False):
            for name in files:
                path = Path(directory) / name
                if path.is_symlink():
                    continue
                os.utime(path, (timestamp, timestamp))
                count += 1
    print(f"Normalized {count} dependency timestamps in {time.monotonic() - start:.1f}s")
    return count


def native_budget(root, configuration):
    root = Path(root)
    paths = []
    for item in cache_paths(root, configuration):
        if item.startswith("!"):
            continue
        path = Path(item)
        if path.name in ("Pods.build", configuration) and path.is_dir():
            paths.extend(child for child in path.iterdir()
                         if not child.name.startswith(("Tidyin", "tidyin", "libTidyin", "libtidyin",
                                                       "Pods", "libPods"))
                         and child.suffix.lower() not in (".app", ".appex", ".xctest"))
        else:
            paths.append(path)
    budget(3072, [str(path) for path in paths], configuration)


def measure_paths(paths):
    expanded = [Path(path).expanduser() for path in paths if Path(path).expanduser().exists()]
    if not expanded:
        return {}
    lines = command("du", "-sk", *(str(path) for path in expanded)).splitlines()
    if len(lines) != len(expanded):
        raise ValueError("Unexpected disk usage output")
    return {str(path): int(line.split()[0]) * 1024 for path, line in zip(expanded, lines)}


def budget(limit_mib, paths, label=None):
    # Fail closed if GitHub cannot report usage. Never change billing settings.
    try:
        sizes = measure_paths(paths)
        size = sum(sizes.values())
        groups = {}
        for path, amount in sizes.items():
            parts = Path(path).parts
            group = next((name for name in ("Pods.build", "XCBuildData", "Products",
                         "ModuleCache.noindex", "SDKStatCaches.noindex") if name in parts), "download")
            if "Build" in parts and "Products" in parts and "Pods.build" not in parts:
                group = "Products" if "XCBuildData" not in parts else "XCBuildData"
            groups[group] = groups.get(group, 0) + amount
        print(f"Cache uncompressed disk usage by group: {json.dumps(groups)}")
        if label and os.environ.get("RUNNER_TEMP"):
            folder = Path(os.environ["RUNNER_TEMP"]) / "tidyin-build"
            folder.mkdir(parents=True, exist_ok=True)
            with (folder / "cache-storage.jsonl").open("a", encoding="utf-8") as stream:
                stream.write(json.dumps({"configuration": label, "bytes": size, "groups": groups}) + "\n")
        usage = json.loads(command("gh", "api",
            f"repos/{os.environ['GITHUB_REPOSITORY']}/actions/cache/usage"))
        used = int(usage["active_caches_size_in_bytes"])
        allowed = 0 < size <= limit_mib * 1024**2 and used + size <= 8 * 1024**3
        print(f"Cache size estimate {size} bytes, repository usage {used} bytes, save {allowed}")
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
        print(f"Cache usage unavailable, skipping save ({type(error).__name__})")
        allowed = False
    output("allowed", str(allowed).lower())


if __name__ == "__main__":
    if sys.argv[1] == "keys":
        keys()
    elif sys.argv[1] == "native-keys":
        native_keys(sys.argv[2])
    elif sys.argv[1] == "native-budget":
        native_budget(sys.argv[2], sys.argv[3])
    elif sys.argv[1] == "normalize":
        normalize_dependency_times(sys.argv[2:])
    elif sys.argv[1] == "budget":
        budget(int(sys.argv[2]), sys.argv[3:])
    else:
        raise SystemExit("Unknown command")
