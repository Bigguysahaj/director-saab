"""The report on one take: one line per check, and no verdict on the whole.

A result is "pass", "fail" or "can't tell". Pass and fail must carry a number,
a limit and the worst frame, and "can't tell" must carry a reason, so a check
that was skipped can never read as a pass.
"""

from __future__ import annotations

import math

PASS, FAIL, CANT_TELL = "pass", "fail", "can't tell"

LABELS = {
    "camera_amount": "Camera: how much of the move",
    "camera_late": "Camera: how late",
    "camera_shake": "Camera: shake",
    "grade": "Grade of the whole picture",
    "wardrobe": "Wardrobe colour",
    "identity": "Identity",
    "people": "Number of people",
    "marks": "Everyone on their mark",
    "frozen": "Frozen frames",
}


def measured(check: str, ok: bool, *, value: float, limit, unit: str, worst_frame: int, who: str | None = None, detail=None) -> dict:
    """`limit` is a number, or [low, high] when the value has to sit between two."""
    if value is None or not math.isfinite(value) or limit is None or worst_frame is None:
        raise ValueError(f"{check}: a pass or fail needs a number, a limit and a worst frame")
    return {
        "check": check, "result": PASS if ok else FAIL, "value": round(float(value), 3), "limit": limit,
        "unit": unit, "worst_frame": int(worst_frame), "who": who, "reason": None, "detail": detail,
    }  # fmt: skip


def cant_tell(check: str, reason: str, detail=None) -> dict:
    if not reason:
        raise ValueError(f"{check}: can't tell needs a reason")
    return {
        "check": check, "result": CANT_TELL, "value": None, "limit": None,
        "unit": None, "worst_frame": None, "who": None, "reason": reason, "detail": detail,
    }  # fmt: skip


# Said on every report, because nothing in a take can show it.
NOTES = [
    "Limits come from damaged stills and are not proven on real takes.",
    "Camera, people and marks assume the stage camera wasn't moved by hand while recording. Existing takes don't record that.",
    "How late counts from the first frame. If the recording and the stage playback didn't start together, that gap is in the number.",
]


def report(take: str, results: list[dict]) -> dict:
    return {"take": take, "checks": results, "notes": NOTES}


def line(r: dict) -> str:
    label = f"{LABELS.get(r['check'], r['check']):<30} {r['result'].upper():<11}"
    if r["result"] == CANT_TELL:
        return f"{label} {r['reason']}"
    limit = f"{r['limit'][0]} to {r['limit'][1]}" if isinstance(r["limit"], (list, tuple)) else r["limit"]
    who = f", {r['who']}" if r["who"] else ""
    return f"{label} {r['value']} {r['unit']} (limit {limit}), worst at frame {r['worst_frame']}{who}"


def to_text(data: dict) -> str:
    return "\n".join([f"Take {data['take']}", ""] + ["  " + line(r) for r in data["checks"]] + [""] + [f"  Note: {n}" for n in data["notes"]])
