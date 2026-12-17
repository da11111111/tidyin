from pathlib import Path
import re
import unittest


class ProductUITestSelection(unittest.TestCase):
    def test_simulator_build_keeps_local_signing_for_keychain(self):
        root = Path(__file__).resolve().parents[2]
        workflow = (root / ".github/workflows/ios-build.yml").read_text(encoding="utf-8")
        step = workflow.split("- name: Build and install the bundled product for the simulator", 1)[1]
        step = step.split("- name: Install the bundled product on the simulator", 1)[0]
        self.assertIn("CODE_SIGN_IDENTITY=-", step)
        self.assertNotIn("CODE_SIGNING_ALLOWED=NO", step)

    def test_all_product_test_classes_are_selected(self):
        root = Path(__file__).resolve().parents[2]
        sources = (root / "ios/UITests").glob("*.swift")
        classes = set()
        for source in sources:
            text = source.read_text(encoding="utf-8")
            classes.update(re.findall(r"final class (Product\w+UITests): ProductUITestCase", text))
        workflow = (root / ".github/workflows/ios-build.yml").read_text(encoding="utf-8")
        selected = set(re.findall(r"-only-testing:TidyinProbeUITests/(Product\w+UITests)", workflow))
        self.assertTrue(classes)
        self.assertEqual(classes, selected)


if __name__ == "__main__":
    unittest.main()
