from pathlib import Path
import re
import unittest


class ProductUITestSelection(unittest.TestCase):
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
