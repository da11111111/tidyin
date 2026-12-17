import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location("ios_cache", Path(__file__).with_name("ios-ci-cache.py"))
cache = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cache)


class CacheKeysTest(unittest.TestCase):
    def test_destination_and_source_change_keys(self):
        with patch.object(cache, "installed_pod_lock", return_value="locked"), patch.object(cache, "output") as output:
            cache.derived("source-a", "device")
            device = output.call_args.args[1]
            cache.derived("source-a", "simulator")
            simulator = output.call_args.args[1]
            cache.derived("source-b", "device")
            changed = output.call_args.args[1]
        self.assertNotEqual(device, simulator)
        self.assertNotEqual(device, changed)

    def test_manifest_must_match_lock(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            pods = root / "product/ios/Pods"
            pods.mkdir(parents=True)
            (root / "product/ios/Podfile.lock").write_text("a", encoding="utf-8")
            manifest = pods / "Manifest.lock"
            manifest.write_text("b", encoding="utf-8")
            with patch.object(cache, "Path", side_effect=lambda path: root / path):
                with self.assertRaises(RuntimeError):
                    cache.installed_pod_lock()
                manifest.write_text("a", encoding="utf-8")
                self.assertEqual(cache.installed_pod_lock(), "a")


if __name__ == "__main__":
    unittest.main()
