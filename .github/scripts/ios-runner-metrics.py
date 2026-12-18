"""Record runner resources and a small, bounded disk probe for CI comparisons."""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time


def read_command(*args):
    try:
        return subprocess.check_output(args, text=True, stderr=subprocess.DEVNULL, timeout=15).strip()
    except (OSError, subprocess.SubprocessError):
        return None


def parse_vm_stat(text):
    if not text:
        return {}
    size = re.search(r"page size of (\d+) bytes", text)
    pages = {}
    for line in text.splitlines():
        match = re.match(r"([^:]+):\s*(\d+)\.?\s*$", line)
        if match:
            pages[match[1].strip()] = int(match[2])
    return {"page_size_bytes": int(size[1]) if size else None, "pages": pages}


def disk_probe(directory, size=8 * 1024 * 1024):
    """Measure bounded sequential write + fsync and cached read on runner temp."""
    if shutil.disk_usage(directory).free < size * 8:
        return {"skipped": "insufficient_free_space"}
    data = os.urandom(min(size, 1024 * 1024))
    with tempfile.TemporaryDirectory(dir=directory) as folder:
        path = Path(folder) / "probe"
        start = time.monotonic()
        with path.open("wb") as stream:
            remaining = size
            while remaining:
                block = data[:remaining]
                stream.write(block)
                remaining -= len(block)
            stream.flush()
            os.fsync(stream.fileno())
        write_seconds = time.monotonic() - start
        start = time.monotonic()
        with path.open("rb") as stream:
            read_bytes = sum(len(block) for block in iter(lambda: stream.read(1024 * 1024), b""))
        read_seconds = time.monotonic() - start
    return {"bytes": read_bytes, "write_fsync_seconds": round(write_seconds, 4),
            "cached_read_seconds": round(read_seconds, 4)}


def snapshot(phase, directory, probe=False):
    result = {"phase": phase, "image_os": os.environ.get("ImageOS"),
              "image_version": os.environ.get("ImageVersion"),
              "runner_arch": os.environ.get("RUNNER_ARCH"),
              "cpu_model": read_command("sysctl", "-n", "machdep.cpu.brand_string"),
              "hardware_model": read_command("sysctl", "-n", "hw.model"),
              "logical_cpus": read_command("sysctl", "-n", "hw.logicalcpu"),
              "physical_cpus": read_command("sysctl", "-n", "hw.physicalcpu"),
              "memory_bytes": read_command("sysctl", "-n", "hw.memsize"),
              "macos_build": read_command("sw_vers", "-buildVersion"),
              "xcode": read_command("xcodebuild", "-version"),
              "memory_pages": parse_vm_stat(read_command("vm_stat"))}
    if hasattr(os, "getloadavg"):
        result["load_average"] = os.getloadavg()
    try:
        result["disk_free_bytes"] = shutil.disk_usage(directory).free
        if probe:
            result["disk_probe"] = disk_probe(directory)
    except OSError as error:
        result["disk_error"] = type(error).__name__
    return result


def main():
    destination, phase = Path(sys.argv[1]), sys.argv[2]
    directory = os.environ.get("RUNNER_TEMP", tempfile.gettempdir())
    result = snapshot(phase, directory, "--io" in sys.argv[3:])
    destination.parent.mkdir(parents=True, exist_ok=True)
    line = json.dumps(result, separators=(",", ":"))
    with destination.open("a", encoding="utf-8") as stream:
        stream.write(line + "\n")
    print("Runner metrics: " + line)


if __name__ == "__main__":
    main()
