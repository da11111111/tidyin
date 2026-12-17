"""Sample build process resource use without recording command arguments."""
import math
import os
import subprocess
import time


BUILD_PROCESSES = {
    "xcodebuild", "XCBBuildService", "swift-frontend", "swiftc", "swift-driver",
    "clang", "clang++", "ld", "libtool", "dsymutil", "codesign", "node", "hermesc",
}


def parse_process(line):
    fields = line.strip().split(maxsplit=4)
    if len(fields) != 5:
        return None
    pid, cpu, rss, elapsed, command = fields
    name = os.path.basename(command)
    if name not in BUILD_PROCESSES:
        return None
    try:
        pid, cpu, rss = int(pid), float(cpu), int(rss)
    except ValueError:
        return None
    if pid <= 0 or rss < 0 or cpu < 0 or not math.isfinite(cpu):
        return None
    return {"pid": pid, "name": name, "cpu_percent": cpu, "rss_kib": rss, "elapsed": elapsed}


def sample_processes(output):
    processes = [process for line in output.splitlines() if (process := parse_process(line)) is not None]
    return sorted(processes, key=lambda item: item["cpu_percent"], reverse=True)


def summarize_sample(processes, elapsed_seconds):
    return {"elapsed_seconds": round(elapsed_seconds),
            "process_count": len(processes),
            "cpu_percent_total": round(sum(p["cpu_percent"] for p in processes), 1),
            "rss_kib_total": sum(p["rss_kib"] for p in processes),
            "top_processes": processes[:12]}


def main():
    import json
    import sys

    start = time.monotonic()
    with open(sys.argv[1], "a", encoding="utf-8", buffering=1) as log:
        while True:
            try:
                output = subprocess.check_output(
                    ["ps", "-axo", "pid=,%cpu=,rss=,etime=,comm="], text=True, timeout=10)
                processes = sample_processes(output)
                record = summarize_sample(processes, time.monotonic() - start)
                line = json.dumps(record, separators=(",", ":"))
            except (OSError, subprocess.SubprocessError) as error:
                line = json.dumps({"monitor_error": type(error).__name__})
            print(line, file=log, flush=True)
            print("Build process sample: " + line, flush=True)
            time.sleep(30)


if __name__ == "__main__":
    main()
