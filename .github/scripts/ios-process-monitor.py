"""Sample build process resource use without recording command arguments."""
import os
import subprocess
import time


BUILD_PROCESSES = {
    "xcodebuild", "XCBBuildService", "swift-frontend", "swiftc", "swift-driver",
    "clang", "clang++", "ld", "libtool", "dsymutil", "codesign", "node", "hermesc",
}


def sample_processes(output):
    processes = []
    for line in output.splitlines():
        fields = line.strip().split(maxsplit=4)
        if len(fields) != 5:
            continue
        pid, cpu, rss, elapsed, command = fields
        name = os.path.basename(command)
        if name not in BUILD_PROCESSES:
            continue
        try:
            processes.append({"pid": int(pid), "name": name, "cpu_percent": float(cpu),
                              "rss_kib": int(rss), "elapsed": elapsed})
        except ValueError:
            continue
    return sorted(processes, key=lambda item: item["cpu_percent"], reverse=True)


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
                record = {"elapsed_seconds": round(time.monotonic() - start),
                          "process_count": len(processes),
                          "cpu_percent_total": round(sum(p["cpu_percent"] for p in processes), 1),
                          "rss_kib_total": sum(p["rss_kib"] for p in processes),
                          "top_processes": processes[:12]}
                line = json.dumps(record, separators=(",", ":"))
            except (OSError, subprocess.SubprocessError) as error:
                line = json.dumps({"monitor_error": type(error).__name__})
            print(line, file=log, flush=True)
            print("Build process sample: " + line, flush=True)
            time.sleep(30)


if __name__ == "__main__":
    main()
