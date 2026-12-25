"""Test 17 of #182: the report keeps every check separate and never sums up."""

import json
import re
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from director_eval.take_report import cant_tell, measured, report, to_text  # noqa: E402

RESULTS = [
    measured("grade", True, value=0.8, limit=3.0, unit="colour difference", worst_frame=12),
    measured("camera_late", False, value=8, limit=2, unit="frames", worst_frame=20),
    cant_tell("wardrobe", "No clothes in view."),
]


class TakeReport(unittest.TestCase):
    def test_no_overall_score(self):
        data = json.loads(json.dumps(report("take-1", RESULTS)))
        text = to_text(data)

        self.assertEqual([c["result"] for c in data["checks"]], ["pass", "fail", "can't tell"])
        for check in data["checks"][:2]:
            for key in ("value", "limit", "worst_frame"):
                self.assertIsNotNone(check[key])
        self.assertEqual(data["checks"][2]["reason"], "No clothes in view.")

        # Nothing beside the take, its checks and the notes, so nowhere for a verdict to be.
        self.assertEqual(set(data), {"take", "checks", "notes"})
        lines = [line for line in text.splitlines() if line.strip()]
        self.assertEqual(sum(bool(re.search(r"\b(PASS|FAIL|CAN'T TELL)\b", line)) for line in lines), 3)
        for shown in ("0.8", "3.0", "12", "8", "20", "No clothes in view."):
            self.assertIn(shown, text)
        self.assertNotRegex(text.lower(), r"overall|total|average|score|verdict")

    def test_a_result_without_its_evidence_is_refused(self):
        with self.assertRaises(ValueError):
            measured("grade", True, value=None, limit=3.0, unit="", worst_frame=1)
        with self.assertRaises(ValueError):
            measured("grade", True, value=float("nan"), limit=3.0, unit="", worst_frame=1)
        with self.assertRaises(ValueError):
            cant_tell("grade", "")


if __name__ == "__main__":
    unittest.main()
