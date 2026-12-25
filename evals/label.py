"""Label one take by eye, before seeing what the checks say.

  npm run eval:label -- <take id> [--scene <name>]

Writes label.json into the take's folder. Nothing is scored here.
"""

from __future__ import annotations

import argparse
import json
import sys

from take import data_dir, take_folder

from director_eval import take_trial
from director_eval.take_report import LABELS

ANSWERS = {"g": "good", "f": "faulty", "c": "can't judge"}


def main() -> int:
    ap = argparse.ArgumentParser(prog="npm run eval:label --")
    ap.add_argument("take", help="the take's folder name in .data/takes/")
    ap.add_argument("--scene", help="name the scene, when takes of one scene have slightly different stages")
    args = ap.parse_args()
    folder = take_folder(data_dir(), args.take)
    if folder is None:
        print(f"No take called {args.take} in {data_dir() / 'takes'}", file=sys.stderr)
        return 2

    take = json.loads((folder / "take.json").read_text())
    print(f"Prompt: {take.get('prompt', '')}")
    if take.get("output") and (folder / take["output"]).is_file():
        print(f"Watch:  {folder / take['output']}")
    for ref in take.get("references", []):
        if ref["type"] == "video_url" and (folder / ref["file"]).is_file():
            print(f"Stage:  {folder / ref['file']}")
    if take_trial.was_scored(folder):
        print("\nThe scores of this take were already shown, so this label won't count in the trial.")

    print("\nFor each check: g = good, f = faulty, c = can't judge, a = this and all the rest are good\n")
    verdicts: dict[str, str] = {}
    for check, name in LABELS.items():
        while check not in verdicts:
            answer = input(f"  {name}: ").strip().lower()
            if answer == "a":
                verdicts.update({c: "good" for c in LABELS if c not in verdicts})
            elif answer in ANSWERS:
                verdicts[check] = ANSWERS[answer]
    fix = input("\nWhat would you change? (Enter to skip) ").strip()
    take_trial.save_label(folder, verdicts, fix, args.scene)
    print(f"Saved {folder / 'label.json'}")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (KeyboardInterrupt, EOFError):
        print("\nNothing saved.")
        sys.exit(1)
