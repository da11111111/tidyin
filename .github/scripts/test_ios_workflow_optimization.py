from pathlib import Path
import unittest


class WorkflowOptimizationTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.workflow = (Path(__file__).resolve().parents[1] / "workflows/ios-build.yml").read_text(encoding="utf-8")

    def test_caches_save_before_following_steps(self):
        names = (
            "Install the Expo app dependencies", "Save npm download cache",
            "Type-check, lint, and test the Expo app",
            "Generate the product Xcode project and install pods", "Save CocoaPods download cache",
            "Compile the product iPhone development build", "Save device native dependencies",
            "Package the existing device build as an unsigned IPA",
            "Build and install the bundled product for the simulator", "Save simulator native dependencies",
            "Build iOS and run UI tests",
        )
        positions = [self.workflow.index("- name: " + name) for name in names]
        self.assertEqual(positions, sorted(positions))

    def test_simulator_architecture_and_required_builds_are_preserved(self):
        self.assertIn('ARCHS="$sim_arch" ONLY_ACTIVE_ARCH=YES', self.workflow)
        self.assertIn('xcrun lipo -archs', self.workflow)
        self.assertIn("-configuration Release", self.workflow)
        self.assertIn("-destination 'generic/platform=iOS'", self.workflow)
        self.assertIn("package-ios-device-ipa.sh", self.workflow)
        self.assertIn("Capture the running app", self.workflow)
        self.assertIn("Collect native diagnostic logs", self.workflow)


if __name__ == "__main__":
    unittest.main()
