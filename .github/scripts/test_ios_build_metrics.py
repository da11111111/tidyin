import importlib.util
import io
import json
from contextlib import redirect_stdout
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("metrics", Path(__file__).with_name("ios-build-metrics.py"))
metrics = importlib.util.module_from_spec(spec)
spec.loader.exec_module(metrics)


class BuildMetricsTests(unittest.TestCase):
    def test_compile_activity_counts_unique_commands_by_target(self):
        line = "SwiftCompile normal arm64 A.swift (in target 'Library' from project 'Pods')"
        other = "CompileC file.o file.m (in target 'Other' from project 'Pods')"
        self.assertEqual(metrics.compile_activity("\n".join((line, line, other))),
                         {"Pods/Library": 1, "Pods/Other": 1})

    def test_parses_parallel_task_totals_separately_from_elapsed_time(self):
        log = """Build Timing Summary
CompileC (12 tasks) | 43.5 seconds
Ld (1 task) | 2 seconds
iOS Bundled 1234ms
       9.25 real        40.5 user         1.5 sys
       123456 maximum resident set size
"""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "device.log"
            path.write_text(log, encoding="utf-8")
            result = metrics.summarize(path)
        self.assertTrue(result["timing_summary_present"])
        self.assertEqual(result["xcode_task_totals"][0],
                         {"task": "CompileC", "count": 12, "aggregate_seconds": 43.5})
        self.assertEqual(result["metro_bundle_seconds"], [1.234])
        self.assertEqual(result["process_resources"], {"real_seconds": 9.25, "user_seconds": 40.5,
                         "sys_seconds": 1.5, "maximum_resident_set_bytes": 123456})

    def test_handles_line_based_time_and_incomplete_logs(self):
        self.assertEqual(metrics.parse_process_resources("real 2.5\nuser 1.0\nsys 0.1\n"),
                         {"real_seconds": 2.5, "user_seconds": 1.0, "sys_seconds": 0.1})
        self.assertEqual(metrics.parse_xcode_tasks("CompileC (1 task) | ... seconds"), [])
        self.assertEqual(metrics.parse_process_resources("real ..."), {})

    def test_writes_only_log_summaries(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            (folder / "device.log").write_text("real 1.0\n", encoding="utf-8")
            (folder / "other.txt").write_text("ignored", encoding="utf-8")
            with redirect_stdout(io.StringIO()):
                metrics.write_summary(folder)
            result = json.loads((folder / "build-metrics.json").read_text(encoding="utf-8"))
        self.assertEqual(list(result), ["device.log"])
        self.assertEqual(result["device.log"]["process_resources"]["real_seconds"], 1.0)


if __name__ == "__main__":
    unittest.main()
