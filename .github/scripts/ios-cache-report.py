"""Collect Actions cache step durations, hit status and compressed sizes."""
from datetime import datetime
import json
import os
from pathlib import Path
import subprocess
import sys


def api(endpoint):
    return json.loads(subprocess.check_output(["gh", "api", endpoint], text=True, timeout=30))


def step_seconds(step):
    try:
        start = datetime.fromisoformat(step["started_at"].replace("Z", "+00:00"))
        end = datetime.fromisoformat(step["completed_at"].replace("Z", "+00:00"))
        return max(0, (end - start).total_seconds())
    except (KeyError, TypeError, AttributeError, ValueError):
        return None


def make_report(jobs, caches, configurations, ref):
    steps = [step for job in jobs for step in job.get("steps", [])]
    result = {}
    for name, config in configurations.items():
        key = config.get("key")
        matches = [cache for cache in caches if key and cache.get("key") == key]
        matches.sort(key=lambda cache: (cache.get("ref") == ref, cache.get("created_at", "")), reverse=True)
        operations = {}
        for operation in ("restore", "save"):
            step = next((s for s in steps if s["name"] == config[operation]), None)
            if step:
                operations[operation] = {"seconds": step_seconds(step), "conclusion": step.get("conclusion")}
        result[name] = {"hit": config.get("hit"), "compressed_bytes": matches[0].get("size_in_bytes")
                        if matches else None, "operations": operations}
    return result


def main():
    repo = os.environ["GITHUB_REPOSITORY"]
    run = os.environ["GITHUB_RUN_ID"]
    attempt = os.environ.get("GITHUB_RUN_ATTEMPT", "1")
    configurations = {}
    for name, restore, save in (
        ("npm", "Restore npm download cache", "Save npm download cache"),
        ("pods", "Restore CocoaPods download cache", "Save CocoaPods download cache"),
        ("device", "Restore device native dependencies", "Save device native dependencies"),
        ("simulator", "Restore simulator native dependencies", "Save simulator native dependencies"),
    ):
        configurations[name] = {"restore": restore, "save": save,
                                "key": os.environ.get(f"CACHE_{name.upper()}_KEY"),
                                "hit": os.environ.get(f"CACHE_{name.upper()}_HIT") or None}
    errors = []
    try:
        jobs = api(f"repos/{repo}/actions/runs/{run}/attempts/{attempt}/jobs?per_page=100")["jobs"]
    except (OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
        jobs = []
        errors.append("jobs: " + type(error).__name__)
    try:
        caches = api(f"repos/{repo}/actions/caches?per_page=100")["actions_caches"]
    except (OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
        caches = []
        errors.append("caches: " + type(error).__name__)
    report = {"caches": make_report(jobs, caches, configurations, os.environ.get("GITHUB_REF")),
              "collection_errors": errors}
    destination = Path(sys.argv[1])
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
