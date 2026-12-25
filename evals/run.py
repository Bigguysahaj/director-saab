"""Runs the image-output eval harness over the golden fixtures.

    npm run eval                       # all cases in evals/fixtures/cases
    npm run eval -- --case st_real     # cases whose filename contains "st_real"
    npm run eval -- --json out.json    # also write the full report

Each case declares `expect: pass|fail` (and optionally `expect_failures`,
metrics that must be among the failing ones). Exit code 1 if any case's
verdict differs from what it expects — that is what CI gates on: known-good
outputs must pass and known-bad outputs must be caught. Take cases have no
verdict: they state what each check should say about each clip.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

EVALS = Path(__file__).resolve().parent
sys.path.insert(0, str(EVALS))

from director_eval import screen_test, sheet, take_checks  # noqa: E402
from director_eval.models import ensure_models  # noqa: E402
from director_eval.take_report import line  # noqa: E402
from director_eval.vision import Vision  # noqa: E402
from fixtures.make_take_clips import build  # noqa: E402

EVALUATORS = {"screen_test": screen_test.evaluate, "character_sheet": sheet.evaluate}


def load_config(path: Path | None = None) -> dict:
    return json.loads((path or EVALS / "config.json").read_text())


def run_case(vis: Vision, cfg: dict, case_path: Path) -> dict:
    case = json.loads(case_path.read_text())
    t0 = time.perf_counter()
    res = EVALUATORS[case["kind"]](vis, cfg, case, case_path.parent)
    failing = [m["metric"] for m in res["metrics"] if m["pass"] is False]
    verdict = "fail" if failing else "pass"
    out = {
        "case": case_path.stem,
        "kind": case["kind"],
        "verdict": verdict,
        "failing": failing,
        "seconds": round(time.perf_counter() - t0, 2),
        **res,
    }
    if "expect" in case:
        missing = [m for m in case.get("expect_failures", []) if m not in failing]
        out["expect"] = case["expect"]
        out["as_expected"] = verdict == case["expect"] and not missing
        if missing:
            out["missing_expected_failures"] = missing
    return out


def run_take_case(vis: Vision, cfg: dict, case_path: Path) -> dict:
    """A take case lists clips, and what each check should say about each clip.
    There is no single verdict: a clip is as expected when every check is."""
    case = json.loads(case_path.read_text())
    t0 = time.perf_counter()
    clips = []
    for n, clip in enumerate(case["clips"]):
        video, stage = build(clip, EVALS / ".out" / "takes" / f"{case_path.stem}-{n + 1}")
        photos = {"cast-1": "../images/cast1_ref.jpg", "cast-2": "../images/cast2_ref.jpg"} | clip.get("photos", {})
        cast = {k: {"name": k.replace("cast-", "Cast "), "photo": case_path.parent / p} for k, p in photos.items()}
        checks = take_checks.evaluate(vis, cfg, video, stage, cast)
        clips.append({"clip": clip["name"], "checks": checks, "wrong": take_surprises(clip, {c["check"]: c for c in checks})})
    return {
        "case": case_path.stem,
        "kind": case["kind"],
        "seconds": round(time.perf_counter() - t0, 2),
        "clips": clips,
        "as_expected": not any(c["wrong"] for c in clips),
    }


def take_surprises(clip: dict, got: dict[str, dict]) -> list[str]:
    wrong = []
    for check, want in clip["expect"].items():
        allowed = want if isinstance(want, list) else [want]
        if got[check]["result"] not in allowed:
            wrong.append(f"{check}: expected {' or '.join(allowed)}, got {got[check]['result']}")
    for field, key in (("value", "expect_value"), ("worst_frame", "expect_worst_frame")):
        for check, (low, high) in clip.get(key, {}).items():
            v = got[check][field]
            if v is None or not low <= v <= high:
                wrong.append(f"{check}: expected {field} {low} to {high}, got {v}")
    for check, who in clip.get("expect_who", {}).items():
        if got[check]["who"] != who:
            wrong.append(f"{check}: expected {who} to be named, got {got[check]['who']}")
    for check in clip.get("expect_lowest", {}):
        scores = (got[check]["detail"] or {}).get(got[check]["who"], {})
        if not scores or min(scores, key=scores.get) != got[check]["worst_frame"]:
            wrong.append(f"{check}: the worst frame isn't the lowest score")
    return wrong


def fmt_value(m: dict) -> str:
    if m["pass"] is None:
        return f"skip ({m['detail']})"
    v = m["value"]
    s = json.dumps(v) if isinstance(v, (dict, list)) else str(v)
    t = m["threshold"]
    ts = json.dumps(t) if isinstance(t, (dict, list)) else str(t)
    return f"{'PASS' if m['pass'] else 'FAIL'}  {s}  (threshold {ts})"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--case", default="", help="substring filter on case filename")
    ap.add_argument("--cases-dir", default=str(EVALS / "fixtures" / "cases"))
    ap.add_argument("--config", default=None)
    ap.add_argument("--json", default=str(EVALS / ".out" / "report.json"))
    ap.add_argument("-v", "--verbose", action="store_true", help="print metric details")
    args = ap.parse_args()

    t0 = time.perf_counter()
    cfg = load_config(Path(args.config) if args.config else None)
    vis = Vision(ensure_models(), cfg["detection"]["face_min_score"])
    cases = sorted(p for p in Path(args.cases_dir).glob("*.json") if args.case in p.stem)
    if not cases:
        print("no cases matched", file=sys.stderr)
        return 2

    reports = []
    for p in cases:
        if json.loads(p.read_text())["kind"] == "take":
            r = run_take_case(vis, cfg, p)
            reports.append(r)
            print(f"\n{'ok  ' if r['as_expected'] else 'XX  '}{r['case']}  [{r['seconds']}s]")
            for c in r["clips"]:
                print(f"    {c['clip']}")
                for check in c["checks"]:
                    print(f"      {line(check)}")
                    if args.verbose and check["detail"] is not None:
                        print(f"        detail: {json.dumps(check['detail'])}")
                for w in c["wrong"]:
                    print(f"      UNEXPECTED {w}")
            continue
        r = run_case(vis, cfg, p)
        reports.append(r)
        status = "" if "as_expected" not in r else ("ok  " if r["as_expected"] else "XX  ")
        exp = f" (expected {r['expect']})" if "expect" in r else ""
        print(f"\n{status}{r['case']}: {r['verdict'].upper()}{exp}  [{r['seconds']}s]")
        if r.get("matched_by"):
            print(f"      people matched to stage figures by {r['matched_by']}")
        for m in r["metrics"]:
            print(f"      {m['metric']:<18} {fmt_value(m)}")
            if args.verbose and m["detail"] is not None:
                print(f"      {'':<18} detail: {json.dumps(m['detail'])}")
        if r.get("missing_expected_failures"):
            print(f"      expected these metrics to fail but they did not: {r['missing_expected_failures']}")
    vis.close()

    Path(args.json).parent.mkdir(parents=True, exist_ok=True)
    Path(args.json).write_text(json.dumps(reports, indent=2, default=str))
    bad = [r["case"] for r in reports if r.get("as_expected") is False]
    print(f"\n{len(reports)} cases, {len(reports) - len(bad)} as expected, {len(bad)} unexpected  [{time.perf_counter() - t0:.1f}s total]")
    if bad:
        print("UNEXPECTED: " + ", ".join(bad))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
