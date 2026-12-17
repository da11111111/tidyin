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


if __name__ == "__main__":
    unittest.main()
