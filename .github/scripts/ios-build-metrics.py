"""Extract timing evidence without treating parallel task totals as elapsed time."""
import json
import re
import sys
from pathlib import Path


def summarize(path):
    text = path.read_text(encoding="utf-8", errors="replace")
    tasks = []
    for line in text.splitlines():
        match = re.match(r"^\s*(.+?)\s+\((\d+) tasks?\)\s*\|\s*([\d.]+) seconds", line)
        if match:
            tasks.append({"task": match[1], "count": int(match[2]),
                          "aggregate_seconds": float(match[3])})
    metro = [int(value) / 1000 for value in re.findall(r"iOS Bundled (\d+)ms", text)]
    resources = {}
    for name in ("real", "user", "sys"):
        match = re.search(rf"\b([\d.]+)[ \t]+{name}\b", text)
        if not match:
            match = re.search(rf"(?m)^{name}[ \t]+([\d.]+)[ \t]*$", text)
        if match:
            resources[name + "_seconds"] = float(match[1])
    memory = re.search(r"(?m)^\s*(\d+)\s+maximum resident set size\s*$", text)
    if memory:
        resources["maximum_resident_set_bytes"] = int(memory[1])
    return {"xcode_task_totals": tasks, "metro_bundle_seconds": metro,
            "process_resources": resources,
            "timing_summary_present": "Build Timing Summary" in text}


if __name__ == "__main__":
    folder = Path(sys.argv[1])
    results = {path.name: summarize(path) for path in sorted(folder.glob("*.log"))}
    (folder / "build-metrics.json").write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(results, indent=2))
