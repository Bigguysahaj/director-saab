"""Compares the checks with the owner's labels on every labelled take.

  npm run eval:trial

Run it once the takes are labelled. Limits come from one group of scenes and
the results from the other. Prints totals per check and saves them to
evals/.out/trial.json. Nothing is uploaded or paid for.
"""

from __future__ import annotations

import json
import sys

from take import EVALS, check_takes, data_dir

from director_eval import take_trial


def main() -> int:
    data = data_dir()
    folders = sorted(p.parent for p in (data / "takes").glob("*/label.json"))
    labels = [json.loads((f / "label.json").read_text()) for f in folders]
    records = [
        {"take": f.name, "scene": label["scene"], "blind": label["blind"], "labels": label["verdicts"], "folder": f}
        for f, label in zip(folders, labels)
    ]
    blind = take_trial.blind_only(records)
    if not blind:
        print(f"No blind labels in {data / 'takes'}. Label takes with: npm run eval:label -- <take id>", file=sys.stderr)
        return 2
    print(f"Checking {len(blind)} labelled takes ({len(records) - len(blind)} left out as not blind)...")
    for record, results in zip(blind, check_takes(data, [r["folder"] for r in blind])):
        record["results"] = results
        take_trial.mark_scored(record["folder"])

    setting, testing = take_trial.split(blind)
    limits = take_trial.set_limits(setting, json.loads((EVALS / "config.json").read_text())["take"])
    rows = take_trial.tally(testing, limits)
    scenes = lambda group: len({r["scene"] for r in group})
    print(f"\nLimits set on {len(setting)} takes from {scenes(setting)} scenes; results from {len(testing)} takes from {scenes(testing)} scenes.")
    if not setting:
        print("No scene fell on the limit-setting side, so the limits are still the ones from damaged stills.")
    print("\n" + take_trial.to_text(rows, limits))
    out = EVALS / ".out" / "trial.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"limits": limits, "checks": rows}, indent=2))
    print("\nSaved to evals/.out/trial.json")
    return 0


if __name__ == "__main__":
    sys.exit(main())
