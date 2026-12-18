import importlib.util
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("runner_metrics", Path(__file__).with_name("ios-runner-metrics.py"))
metrics = importlib.util.module_from_spec(spec)
spec.loader.exec_module(metrics)


class RunnerMetricsTest(unittest.TestCase):
    def test_vm_stat_parses_page_size_and_counts(self):
        result = metrics.parse_vm_stat(
            "Mach Virtual Memory Statistics: (page size of 16384 bytes)\n"
            "Pages free: 123.\nPages active: 456.\nignored line\n"
        )
        self.assertEqual(result["page_size_bytes"], 16384)
        self.assertEqual(result["pages"], {"Pages free": 123, "Pages active": 456})
        self.assertEqual(metrics.parse_vm_stat(None), {})

    def test_disk_probe_cleans_up_and_reports_size(self):
        with tempfile.TemporaryDirectory() as folder:
            result = metrics.disk_probe(folder, 4096)
            self.assertEqual(result["bytes"], 4096)
            self.assertGreaterEqual(result["write_fsync_seconds"], 0)
            self.assertEqual(list(Path(folder).iterdir()), [])


if __name__ == "__main__":
    unittest.main()
