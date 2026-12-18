import importlib.util
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location("ios_cache", Path(__file__).with_name("ios-ci-cache.py"))
cache = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cache)


class CacheKeysTest(unittest.TestCase):
    def test_reporting_changes_do_not_invalidate_but_build_changes_do(self):
        workflow = (Path(__file__).resolve().parents[1] / "workflows/ios-build.yml").read_text(encoding="utf-8")
        original = cache.build_settings_fingerprint(workflow)
        report = workflow.replace("python3 .github/scripts/ios-build-metrics.py", "python3 changed-report.py")
        self.assertEqual(original, cache.build_settings_fingerprint(report))
        self.assertNotEqual(original, cache.build_settings_fingerprint(workflow.replace("-configuration Release", "-configuration Debug")))
        self.assertNotEqual(original, cache.build_settings_fingerprint(workflow.replace('EXPO_NO_TELEMETRY: "1"', 'EXPO_NO_TELEMETRY: "0"')))

    def test_budget_reserves_headroom_and_fails_closed(self):
        with patch.object(cache, "measure_paths", return_value={"a": 2 * 1024**3}), \
             patch.object(cache, "command", return_value='{"active_caches_size_in_bytes": 4427198841}'), \
             patch.object(cache, "output") as output, patch.dict(os.environ, {"GITHUB_REPOSITORY": "a/b"}, clear=True):
            cache.budget(3072, ["a"])
            output.assert_called_with("allowed", "true")
        with patch.object(cache, "measure_paths", side_effect=OSError()), patch.object(cache, "output") as output:
            cache.budget(3072, ["a"])
            output.assert_called_with("allowed", "false")

    def test_destination_and_source_change_keys(self):
        device = cache.derived("source-a", "locked", "generated", "device")
        simulator = cache.derived("source-a", "locked", "generated", "simulator")
        changed = cache.derived("source-b", "locked", "generated", "device")
        self.assertNotEqual(device, simulator)
        self.assertNotEqual(device, changed)
        self.assertNotEqual(device, cache.derived("source-a", "other-lock", "generated", "device"))
        self.assertNotEqual(device, cache.derived("source-a", "locked", "other-project", "device"))

    def test_app_and_local_swift_changes_reuse_external_key_but_definitions_invalidate(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            app = root / "product/app/screen.tsx"
            app.parent.mkdir(parents=True)
            app.write_text("export const screen = 1", encoding="utf-8")
            for name in ("package.json", "package-lock.json", "app.json", "app.config.js"):
                (root / "product" / name).write_text("one", encoding="utf-8")
            podspec = root / "product/modules/Local/Local.podspec"
            podspec.parent.mkdir(parents=True)
            podspec.write_text("one", encoding="utf-8")
            swift = podspec.with_name("Local.swift")
            swift.write_text("one", encoding="utf-8")
            original = cache.pod_definitions(root / "product")
            app.write_text("export const screen = 2", encoding="utf-8")
            swift.write_text("two", encoding="utf-8")
            self.assertEqual(original, cache.pod_definitions(root / "product"))
            podspec.write_text("two", encoding="utf-8")
            self.assertNotEqual(original, cache.pod_definitions(root / "product"))

    def test_generated_inputs_include_pods_but_ignore_generated_app_project_ids(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            app = root / "tidyin.xcodeproj/project.pbxproj"
            pods = root / "Pods/Pods.xcodeproj/project.pbxproj"
            app.parent.mkdir(parents=True)
            pods.parent.mkdir(parents=True)
            app.write_text("one", encoding="utf-8")
            pods.write_text("one", encoding="utf-8")
            first = cache.generated_inputs_digest(root)
            app.write_text("two", encoding="utf-8")
            self.assertEqual(first, cache.generated_inputs_digest(root))
            pods.write_text("two", encoding="utf-8")
            self.assertNotEqual(first, cache.generated_inputs_digest(root))

    def test_symlink_target_change_invalidates_generated_inputs(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "first").write_text("one", encoding="utf-8")
            (root / "second").write_text("two", encoding="utf-8")
            link = root / "link"
            try:
                link.symlink_to("first")
            except OSError:
                self.skipTest("Symbolic links are unavailable")
            first = cache.generated_inputs_digest(root)
            link.unlink()
            link.symlink_to("second")
            self.assertNotEqual(first, cache.generated_inputs_digest(root))

    def test_native_keys_hash_generated_inputs_once(self):
        with patch.object(cache, "installed_pod_lock", return_value="lock"), \
             patch.object(cache, "generated_inputs_digest", return_value="generated") as fingerprint, \
             patch.object(cache, "output") as output, patch.object(cache, "multiline_output"), \
             patch.dict(os.environ, {"RUNNER_TEMP": "temp"}):
            cache.native_keys("base")
            fingerprint.assert_called_once()
            self.assertEqual([call.args[0] for call in output.call_args_list], ["device", "simulator"])

    def test_local_products_are_excluded_from_both_cache_destinations(self):
        for configuration in ("Debug-iphoneos", "Release-iphonesimulator"):
            paths = cache.cache_paths(Path("derived"), configuration)
            for pattern in ("Tidyin*", "tidyin*", "Pods*", "libPods*", "*.app", "*.appex", "*.xctest"):
                self.assertTrue(any(path.startswith("!") and path.endswith("/" + pattern) for path in paths))

    def test_explicit_modules_and_prefix_headers_follow_the_build_database(self):
        for configuration in ("Debug-iphoneos", "Release-iphonesimulator"):
            paths = cache.cache_paths(Path("derived"), configuration)
            for directory in ("XCBuildData", "ExplicitPrecompiledModules", "PrecompiledHeaders"):
                self.assertIn(str(Path("derived") / "Build/Intermediates.noindex" / directory), paths)
        self.assertTrue(cache.derived("base", "lock", "generated", "device").startswith("ios-device-external-v4-"))

    def test_normalization_only_changes_explicit_roots_and_skips_links(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            dependency = root / "dependency"
            dependency.mkdir()
            source = dependency / "source.swift"
            source.write_text("source", encoding="utf-8")
            outside = root / "local.swift"
            outside.write_text("local", encoding="utf-8")
            original = outside.stat().st_mtime
            try:
                (dependency / "link.swift").symlink_to(outside)
            except OSError:
                pass
            self.assertEqual(cache.normalize_dependency_times([dependency]), 1)
            self.assertEqual(source.stat().st_mtime, 946684800)
            self.assertEqual(outside.stat().st_mtime, original)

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
