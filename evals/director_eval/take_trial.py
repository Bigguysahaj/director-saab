"""Labels by eye, and the trial that compares them with the take checks (#185).

A label says what the owner saw, check by check, before any score was shown.
The trial sets limits on some scenes and counts results on the others.
"""

from __future__ import annotations

import hashlib
import json
import time
from math import comb
from pathlib import Path

from .take_report import CANT_TELL, FAIL, LABELS

VERDICTS = ("good", "faulty", "can't judge")

# The bar, from #182: at least 8 in 10 faults caught and at most 1 false alarm
# in 20 good takes, each shown with 95% confidence (one-sided).
MIN_CAUGHT = 0.8
MAX_ALARMS = 0.05

SETTING_SHARE = 4  # one scene in four sets the limits; testing needs the most takes

# The config.json limit each check's number is held against. Identity, people
# and frozen frames aren't here: their result also depends on how long a fault
# lasts, so it can't be re-decided from one number.
LIMIT_KEYS = {
    "camera_amount": "camera_amount_max_error_percent",
    "camera_late": "camera_max_late_frames",
    "camera_shake": "camera_max_shake_percent",
    "grade": "grade_max_change",
    "wardrobe": "wardrobe_max_change",
    "marks": "marks_max_off_percent",
}


# ---- labels -------------------------------------------------------------------


def mark_scored(folder: Path) -> None:
    """Call before showing a take's scores, so a later label isn't counted as blind."""
    (folder / "scored.json").write_text(json.dumps({"at": int(time.time())}))


def was_scored(folder: Path) -> bool:
    # Reports saved before scored.json existed count too.
    report = Path(__file__).resolve().parents[1] / ".out" / f"take-{folder.name}.json"
    return (folder / "scored.json").exists() or report.exists()


def scene_of(folder: Path) -> str:
    """Takes shot from the same stage layout are one scene."""
    try:
        stage = json.loads((folder / "stage.json").read_text())
    except (OSError, ValueError):
        return f"take-{folder.name}"  # no stage: nothing says two takes share a scene
    return "stage-" + hashlib.sha256(json.dumps(stage, sort_keys=True).encode()).hexdigest()[:12]


def save_label(folder: Path, verdicts: dict[str, str], fix: str, scene: str | None = None) -> dict:
    missing = [c for c in LABELS if verdicts.get(c) not in VERDICTS]
    if missing:
        raise ValueError(f"Each check needs one of {', '.join(VERDICTS)}. Missing: {', '.join(missing)}")
    take = json.loads((folder / "take.json").read_text())
    label = {
        "verdicts": {c: verdicts[c] for c in LABELS},
        "fix": fix,
        "scene": scene or scene_of(folder),
        "stage": "stage.json" if (folder / "stage.json").is_file() else None,
        "video": take.get("output"),
        "blind": not was_scored(folder),
        "at": int(time.time()),
    }
    (folder / "label.json").write_text(json.dumps(label, indent=2))
    return label


# ---- the trial ----------------------------------------------------------------


def blind_only(records: list[dict]) -> list[dict]:
    return [r for r in records if r["blind"]]


def split(records: list[dict]) -> tuple[list[dict], list[dict]]:
    """(sets the limits, tests them). A scene's side depends only on its name,
    so it never moves as takes are added."""
    setting = lambda r: int(hashlib.sha256(r["scene"].encode()).hexdigest()[:8], 16) % SETTING_SHARE == 0
    return [r for r in records if setting(r)], [r for r in records if not setting(r)]


def badness(result: dict) -> float | None:
    """The check's number, turned so that bigger is worse; None when it can't be
    held against its config limit."""
    if result["result"] == CANT_TELL or result["check"] not in LIMIT_KEYS:
        return None
    if result["check"] == "camera_amount":
        # The other camera-amount results (stray from the path, drift of a still
        # shot) are different numbers with their own limits.
        return abs(result["value"] - 100) if isinstance(result["limit"], list) else None
    return abs(result["value"])


def failed(result: dict, limits: dict[str, float]) -> bool:
    value = badness(result)
    return result["result"] == FAIL if value is None else value > limits[result["check"]]


def judged(records: list[dict], check: str) -> list[tuple[str, dict]]:
    """(the owner's verdict, the check's result) for takes the owner could judge."""
    out = []
    for r in records:
        label = r["labels"].get(check)
        out += [(label, c) for c in r["results"] if c["check"] == check and label in ("good", "faulty")]
    return out


def set_limits(records: list[dict], config: dict) -> dict[str, float]:
    """For each check, the limit that catches the most labelled faults without
    going over the false alarm bar; the config's own when there's nothing to
    learn from."""
    limits = {}
    for check, key in LIMIT_KEYS.items():
        default = limits[check] = config[key]
        seen = [(label, badness(c)) for label, c in judged(records, check)]
        good = [v for label, v in seen if label == "good" and v is not None]
        faulty = [v for label, v in seen if label == "faulty" and v is not None]
        if not good or not faulty:
            continue
        values = sorted(set(good + faulty))
        options = [default] + [(a + b) / 2 for a, b in zip(values, values[1:])]

        def worth(limit: float):
            alarms = sum(v > limit for v in good) / len(good)
            caught = sum(v > limit for v in faulty) / len(faulty)
            return (alarms <= MAX_ALARMS, caught if alarms <= MAX_ALARMS else -alarms, -alarms, -abs(limit - default))

        limits[check] = max(options, key=worth)
    return limits


def needed(errors: int, rate: float) -> int:
    """Fewest takes that show, at 95% confidence, a rate under `rate` with this many errors."""
    n = errors + 1
    while sum(comb(n, i) * rate**i * (1 - rate) ** (n - i) for i in range(errors + 1)) > 0.05:
        n += 1
    return n


def judge(good: int, false_alarms: int, faulty: int, caught: int) -> dict:
    missed = faulty - caught
    more_good = max(0, needed(false_alarms, MAX_ALARMS) - good)
    more_faulty = max(0, needed(missed, 1 - MIN_CAUGHT) - faulty)
    if (good and false_alarms / good > MAX_ALARMS) or (faulty and caught / faulty < MIN_CAUGHT):
        status = "not working"
    elif more_good or more_faulty:
        status = "not proven yet"
    else:
        status = "proven"
    return {
        "good": good, "false_alarms": false_alarms, "faulty": faulty, "caught": caught,
        "more_good": more_good, "more_faulty": more_faulty, "status": status,
    }  # fmt: skip


def tally(records: list[dict], limits: dict[str, float]) -> dict[str, dict]:
    rows = {}
    for check in LABELS:
        seen = judged(records, check)
        # "Can't tell" on a faulty take is a miss. On a good one it is no alarm,
        # but it proves nothing either, so it isn't counted as a good take.
        faulty = [c for label, c in seen if label == "faulty"]
        good = [c for label, c in seen if label == "good" and c["result"] != CANT_TELL]
        unread = sum(c["result"] == CANT_TELL for _, c in seen)
        read = lambda c: c["result"] != CANT_TELL and failed(c, limits)
        rows[check] = judge(len(good), sum(map(read, good)), len(faulty), sum(map(read, faulty)))
        rows[check] |= {"cant_tell": unread, "judged": len(seen)}
    return rows


def to_text(rows: dict[str, dict], limits: dict[str, float]) -> str:
    lines = []
    for check, r in rows.items():
        more = [f"{r[k]} more {w}" for k, w in (("more_good", "good"), ("more_faulty", "faulty")) if r[k]]
        status = r["status"].upper() + (f", needs {' and '.join(more)}" if more and r["status"] == "not proven yet" else "")
        limit = f"limit {round(limits[check], 3)}, " if check in limits else ""
        lines.append(
            f"{LABELS[check]:<30} {status}\n"
            f"    {limit}caught {r['caught']} of {r['faulty']} faulty, {r['false_alarms']} false alarms on {r['good']} good, "
            f"can't tell {r['cant_tell']} of {r['judged']}"
        )
    return "\n".join(lines)
