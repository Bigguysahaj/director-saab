"""Checks one saved take against the stage it was shot from.

  npm run eval:take -- <take id>

Reads .data/takes/<take id>/ on this computer. Nothing is uploaded or paid
for. The report is printed and saved to evals/.out/take-<take id>.json. The
exit code only says whether the checks ran, never whether the take is good.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from pathlib import Path

# Quiets the model libraries, as run.sh does for the other evals.
os.environ.setdefault("GLOG_minloglevel", "2")
os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "3")

EVALS = Path(__file__).resolve().parent
ROOT = EVALS.parent
sys.path.insert(0, str(EVALS))

from director_eval import take_checks, take_trial  # noqa: E402
from director_eval.models import ensure_models  # noqa: E402
from director_eval.take_report import LABELS, cant_tell, report, to_text  # noqa: E402
from director_eval.vision import Vision  # noqa: E402


def stage_frames(folder: Path, take: dict) -> dict:
    """The stage for every frame, from evals/stage-frames.mjs, or no frames and the reason."""
    none = lambda reason: {"schema": "director-stage-frames/v1", "frames": None, "reason": reason}
    script = EVALS / "stage-frames.mjs"
    if not script.exists():
        return none("The stage exporter (evals/stage-frames.mjs) isn't in this checkout.")
    sent = next((r["file"] for r in take.get("references", []) if r["type"] == "video_url"), None)
    if sent is None:
        return none("No stage recording was sent with this take.")
    if not (folder / sent).is_file():
        return none("The stage recording sent with this take isn't saved on this computer.")
    try:
        clip = take_checks.read_clip(folder / sent, 1)
    except ValueError:
        return none("The stage recording sent with this take can't be read.")
    # The recorder's frame rate wanders, so its length comes from timestamps.
    args = [str(folder), f"{clip.seconds:.3f}", str(clip.width), str(clip.height)]
    try:
        run = subprocess.run(["node", str(script), *args], capture_output=True, text=True, timeout=120, cwd=ROOT)
        if run.returncode == 0:
            return json.loads(run.stdout)
        problem = (run.stderr.strip().splitlines() or ["no message"])[-1]
    except (OSError, subprocess.TimeoutExpired, json.JSONDecodeError) as err:
        problem = str(err)
    return none(f"The stage exporter didn't run ({problem}). It needs Node and npm install.")


def cast_photos(data: Path) -> dict[str, dict]:
    out = {}
    for roster in data.glob("projects/*/cast/roster.json"):
        for m in json.loads(roster.read_text()):
            out[m["id"]] = {"name": m["name"], "photo": roster.parent / m["id"] / m["photo"] if m.get("photo") else None}
    return out


def take_folder(data: Path, take_id: str) -> Path | None:
    folder = data / "takes" / take_id
    if not re.fullmatch(r"[A-Za-z0-9_-]+", take_id) or not (folder / "take.json").is_file():
        return None
    return folder


def data_dir() -> Path:
    return Path(os.environ.get("DIRECTOR_DATA_DIR", ROOT / ".data")).resolve()


def check_takes(data: Path, folders: list[Path]) -> list[list[dict]]:
    """Every check on each saved take."""
    vis = None
    out = []
    for folder in folders:
        take = json.loads((folder / "take.json").read_text())
        if take.get("output") and (folder / take["output"]).is_file():
            if vis is None:
                cfg = json.loads((EVALS / "config.json").read_text())
                vis = Vision(ensure_models(), cfg["detection"]["face_min_score"])
            out.append(take_checks.evaluate(vis, cfg, folder / take["output"], stage_frames(folder, take), cast_photos(data)))
        else:
            why = "The take's video isn't saved on this computer." if take.get("output") else "This take has no saved video."
            out.append([cant_tell(check, why) for check in LABELS])
    if vis:
        vis.close()
    return out


def main() -> int:
    ap = argparse.ArgumentParser(prog="npm run eval:take --")
    ap.add_argument("take", help="the take's folder name in .data/takes/")
    take_id = ap.parse_args().take
    data = data_dir()
    folder = take_folder(data, take_id)
    if folder is None:
        print(f"No take called {take_id} in {data / 'takes'}", file=sys.stderr)
        return 2
    results = check_takes(data, [folder])[0]
    take_trial.mark_scored(folder)
    done = report(take_id, results)
    out = EVALS / ".out" / f"take-{take_id}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(done, indent=2))
    print(to_text(done))
    print(f"\nSaved to {out.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
