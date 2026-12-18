import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("cache_report", Path(__file__).with_name("ios-cache-report.py"))
report = importlib.util.module_from_spec(spec)
spec.loader.exec_module(report)


class CacheReportTest(unittest.TestCase):
    def test_reports_step_duration_hit_and_matching_ref_size(self):
        jobs = [{"steps": [
            {"name": "restore", "started_at": "2026-12-18T00:00:00Z",
             "completed_at": "2026-12-18T00:00:07Z", "conclusion": "success"},
            {"name": "save", "started_at": None, "completed_at": None, "conclusion": "skipped"},
        ]}]
        caches = [{"key": "key", "ref": "other", "size_in_bytes": 10},
                  {"key": "key", "ref": "branch", "size_in_bytes": 20}]
        result = report.make_report(jobs, caches, {
            "device": {"key": "key", "hit": "true", "restore": "restore", "save": "save"}
        }, "branch")["device"]
        self.assertEqual(result["compressed_bytes"], 20)
        self.assertEqual(result["hit"], "true")
        self.assertEqual(result["operations"]["restore"]["seconds"], 7)
        self.assertIsNone(result["operations"]["save"]["seconds"])

    def test_missing_information_is_unknown(self):
        result = report.make_report([], [], {
            "device": {"key": None, "hit": None, "restore": "restore", "save": "save"}
        }, "branch")["device"]
        self.assertIsNone(result["compressed_bytes"])
        self.assertEqual(result["operations"], {})


if __name__ == "__main__":
    unittest.main()
