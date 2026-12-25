"""Tests 18 to 21 of #182, now #185: blind labels, the scene split and the trial report."""

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from director_eval import take_trial  # noqa: E402
from director_eval.take_report import LABELS, cant_tell, measured  # noqa: E402

LIMITS = json.loads((Path(__file__).resolve().parent.parent / "config.json").read_text())["take"]


def make_take(data: Path, take_id: str, scene: int = 0) -> Path:
    folder = data / "takes" / take_id
    folder.mkdir(parents=True)
    (folder / "take.json").write_text(json.dumps({"id": take_id, "output": "out.mp4"}))
    (folder / "stage.json").write_text(json.dumps({"objects": [{"id": scene}]}))
    return folder


def grade(value: float) -> dict:
    limit = LIMITS["grade_max_change"]
    return measured("grade", value <= limit, value=value, limit=limit, unit="colour difference", worst_frame=1)


def record(n: int, scene: str, label: str, result: dict, blind: bool = True) -> dict:
    return {"take": f"t{n}", "scene": scene, "blind": blind, "labels": {result["check"]: label}, "results": [result]}


class Labels(unittest.TestCase):
    def test_labels_are_blind_and_stay_with_the_take(self):
        with tempfile.TemporaryDirectory() as tmp:
            first, second = make_take(Path(tmp), "a"), make_take(Path(tmp), "b")
            verdicts = {check: "good" for check in LABELS} | {"grade": "faulty"}

            take_trial.save_label(first, verdicts, "warmer by half")
            take_trial.mark_scored(first)
            take_trial.mark_scored(second)
            take_trial.save_label(second, verdicts, "")

            saved = json.loads((first / "label.json").read_text())
            self.assertEqual(saved["verdicts"], verdicts)
            self.assertEqual(saved["fix"], "warmer by half")
            self.assertEqual((saved["stage"], saved["video"]), ("stage.json", "out.mp4"))
            self.assertTrue(saved["blind"])
            self.assertFalse(json.loads((second / "label.json").read_text())["blind"])
            # Changing a label after seeing the scores spoils it.
            take_trial.save_label(first, verdicts, "")
            self.assertFalse(json.loads((first / "label.json").read_text())["blind"])

        records = [record(1, "s1", "good", grade(0.2)), record(2, "s1", "good", grade(0.2), blind=False)]
        self.assertEqual(take_trial.blind_only(records), records[:1])

    def test_a_label_must_answer_every_check(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = make_take(Path(tmp), "a")
            with self.assertRaises(ValueError):
                take_trial.save_label(folder, {"grade": "good"}, "")
            with self.assertRaises(ValueError):
                take_trial.save_label(folder, {check: "fine" for check in LABELS}, "")
            self.assertFalse((folder / "label.json").exists())


class Split(unittest.TestCase):
    def test_scenes_are_never_on_both_sides(self):
        records = [
            record(n, f"scene-{n % 6}", "faulty" if n % 3 == 0 else "good", grade(1.0 if n % 3 == 0 else 0.4 + n % 4 / 10))
            for n in range(20)
        ]
        setting, testing = take_trial.split(records)

        self.assertTrue(setting and testing)
        self.assertFalse({r["scene"] for r in setting} & {r["scene"] for r in testing})
        self.assertEqual(len(setting) + len(testing), 20)
        self.assertEqual(take_trial.split(list(reversed(records)))[0], list(reversed(setting)))

        limits = take_trial.set_limits(setting, LIMITS)
        self.assertNotEqual(limits["grade"], LIMITS["grade_max_change"])  # learned from the setting side
        changed = [r if r in setting else record(99, r["scene"], "good", grade(9.0)) for r in records]
        self.assertEqual(take_trial.set_limits(take_trial.split(changed)[0], LIMITS), limits)

    def test_a_scene_is_the_same_stage(self):
        with tempfile.TemporaryDirectory() as tmp:
            a, b, c = (make_take(Path(tmp), name, scene) for name, scene in (("a", 1), ("b", 1), ("c", 2)))
            self.assertEqual(take_trial.scene_of(a), take_trial.scene_of(b))
            self.assertNotEqual(take_trial.scene_of(a), take_trial.scene_of(c))


class Trial(unittest.TestCase):
    def test_a_check_without_enough_takes_is_not_proven_yet(self):
        for good, alarms, faulty, caught, proven, more in [
            (58, 0, 14, 14, False, (1, 0)),
            (59, 0, 14, 14, True, (0, 0)),
            (92, 1, 14, 14, False, (1, 0)),
            (93, 1, 14, 14, True, (0, 0)),
            (59, 0, 13, 13, False, (0, 1)),
            (59, 0, 21, 20, False, (0, 1)),
            (59, 0, 22, 21, True, (0, 0)),
        ]:
            with self.subTest(good=good, alarms=alarms, faulty=faulty, caught=caught):
                row = take_trial.judge(good, alarms, faulty, caught)
                self.assertEqual(row["status"], "proven" if proven else "not proven yet")
                self.assertEqual((row["more_good"], row["more_faulty"]), more)
        self.assertEqual(take_trial.judge(20, 3, 14, 14)["status"], "not working")
        self.assertEqual(take_trial.judge(59, 0, 10, 7)["status"], "not working")
        self.assertEqual(take_trial.judge(0, 0, 0, 0)["status"], "not proven yet")

    def test_cant_tell_cannot_be_used_to_hide(self):
        hidden = cant_tell("grade", "Too little detail.")
        records = [record(n, "s", "faulty", hidden) for n in range(10)]
        records += [record(10 + n, "s", "good", hidden if n % 2 else grade(0.2)) for n in range(20)]
        records += [record(40, "s", "can't judge", grade(9.0))]

        row = take_trial.tally(records, {"grade": LIMITS["grade_max_change"]})["grade"]

        self.assertEqual((row["faulty"], row["caught"]), (10, 0))
        self.assertEqual((row["good"], row["false_alarms"]), (10, 0))
        self.assertEqual(row["cant_tell"], 20)
        self.assertEqual(row["status"], "not working")
        self.assertIn("20 of 30", take_trial.to_text({"grade": row}, {"grade": 1.5}))


if __name__ == "__main__":
    unittest.main()
