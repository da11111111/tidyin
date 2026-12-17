import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("monitor", Path(__file__).with_name("ios-process-monitor.py"))
monitor = importlib.util.module_from_spec(spec)
spec.loader.exec_module(monitor)


class MonitorTests(unittest.TestCase):
    def test_selects_build_processes_without_arguments(self):
        sample = """  21  12.5  1024  00:12 /usr/bin/clang
  22   1.0   512  01:00 /usr/bin/other
  23  90.0  2048  00:02 /usr/bin/swift-frontend
malformed
"""
        result = monitor.sample_processes(sample)
        self.assertEqual([item["name"] for item in result], ["swift-frontend", "clang"])
        self.assertEqual(result[0]["cpu_percent"], 90.0)
        self.assertNotIn("command", result[0])

    def test_ignores_invalid_values(self):
        self.assertEqual(monitor.sample_processes("bad NaN nope 00:01 /usr/bin/clang"), [])
        self.assertEqual(monitor.sample_processes("""1 NaN 100 00:01 /usr/bin/clang
2 inf 100 00:01 /usr/bin/clang
3 -1 100 00:01 /usr/bin/clang
4 1 -100 00:01 /usr/bin/clang
"""), [])

    def test_summarizes_resources_without_command_arguments(self):
        processes = monitor.sample_processes("21 12.5 1024 00:12 /usr/bin/clang\n")
        sample = monitor.summarize_sample(processes, 12.4)
        self.assertEqual(sample["elapsed_seconds"], 12)
        self.assertEqual(sample["process_count"], 1)
        self.assertEqual(sample["cpu_percent_total"], 12.5)
        self.assertEqual(sample["rss_kib_total"], 1024)
        self.assertNotIn("command", sample["top_processes"][0])


if __name__ == "__main__":
    unittest.main()
