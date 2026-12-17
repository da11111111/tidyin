"""Create exact cache keys and enforce a conservative repository storage budget."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys


def command(*args):
    return subprocess.check_output(args, text=True).strip()


def digest(*values):
    return hashlib.sha256("\0".join(values).encode()).hexdigest()


def output(name, value):
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as stream:
        print(f"{name}={value}", file=stream)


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
    )
    tracked = command("git", "ls-files", "-s", "--", "product", "ios",
                      ".github/workflows/ios-build.yml", ".github/scripts")
    source = digest(tracked)
    output("npm", "ios-npm-v1-" + digest(sys.platform, command("uname", "-m"),
                                         command("node", "--version"), lock))
    output("pods", "ios-pods-v1-" + digest(toolchain, source, lock))
    output("base", digest(toolchain, source, lock))


def derived(base):
    lock = Path("product/ios/Podfile.lock").read_text(encoding="utf-8")
    manifest = Path("product/ios/Pods/Manifest.lock").read_text(encoding="utf-8")
    if lock != manifest:
        raise RuntimeError("Pod lock and installed manifest differ")
    output("key", "ios-simulator-derived-v1-" + digest(base, lock))


def budget(limit_mib, paths):
    # Fail closed if GitHub cannot report usage. Never change billing settings.
    try:
        usage = json.loads(command("gh", "api",
            f"repos/{os.environ['GITHUB_REPOSITORY']}/actions/cache/usage"))
        used = int(usage["active_caches_size_in_bytes"])
        size = 0
        for path in paths:
            expanded = Path(path).expanduser()
            if expanded.exists():
                size += int(command("du", "-sk", str(expanded)).split()[0]) * 1024
        allowed = 0 < size <= limit_mib * 1024**2 and used + size <= 6 * 1024**3
        print(f"Cache size estimate {size} bytes, repository usage {used} bytes, save {allowed}")
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
        print(f"Cache usage unavailable, skipping save ({type(error).__name__})")
        allowed = False
    output("allowed", str(allowed).lower())


if __name__ == "__main__":
    if sys.argv[1] == "keys":
        keys()
    elif sys.argv[1] == "derived":
        derived(sys.argv[2])
    elif sys.argv[1] == "budget":
        budget(int(sys.argv[2]), sys.argv[3:])
    else:
        raise SystemExit("Unknown command")
