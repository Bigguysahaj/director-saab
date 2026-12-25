"""Checks one take against the stage it was shot from.

Every check answers pass, fail or can't tell (see take_report.py). The stage
comes as director-stage-frames/v1: the camera and every mannequin's joints for
each frame, or a reason why there are none.
"""

from __future__ import annotations

import itertools
import math
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

from . import take_motion as motion
from .take_report import CANT_TELL, PASS, cant_tell, measured
from .vision import Person, Vision

CAMERA = ("camera_amount", "camera_late", "camera_shake")
TORSO = ("left_shoulder", "right_shoulder", "left_hip", "right_hip")
GREYS = np.array([0.05, 0.18, 0.5])


@dataclass
class Clip:
    fps: float
    times: list[float]  # when each frame shows, in seconds
    width: int
    height: int
    small: list[np.ndarray]  # every frame, at most 640 wide
    samples: list[int]  # frames looked at closely
    full: dict[int, np.ndarray]  # the sampled frames at full size

    @property
    def count(self) -> int:
        return len(self.small)

    @property
    def seconds(self) -> float:
        return self.times[-1] + 1 / self.fps


def read_clip(path: str | Path, samples_per_second: float) -> Clip:
    cap = cv2.VideoCapture(str(path))
    fps = cap.get(cv2.CAP_PROP_FPS)
    if not cap.isOpened() or not 1 <= fps <= 240:
        raise ValueError(f"cannot read video: {path}")
    every = max(1, round(fps / samples_per_second))
    small, full, times, last = [], {}, [], None
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        times.append(cap.get(cv2.CAP_PROP_POS_MSEC) / 1000)
        if len(small) % every == 0:
            full[len(small)] = frame
        s = min(1.0, 640 / frame.shape[1])
        small.append(cv2.resize(frame, None, fx=s, fy=s, interpolation=cv2.INTER_AREA) if s < 1 else frame)
        last = frame
    cap.release()
    if len(small) < 2:
        raise ValueError(f"video has fewer than two frames: {path}")
    full[len(small) - 1] = last
    h, w = last.shape[:2]
    return Clip(fps, times, w, h, small, sorted(full), full)


# ---- colour -------------------------------------------------------------------


def linear(bgr: np.ndarray) -> np.ndarray:
    v = np.float32(bgr) / 255
    return np.where(v <= 0.04045, v / 12.92, ((v + 0.055) / 1.055) ** 2.4)


def oklab(bgr_linear: np.ndarray) -> np.ndarray:
    """Oklab times 100: a difference of about 2 is just noticeable."""
    rgb = np.clip(bgr_linear[..., ::-1], 0, None)
    lms = rgb @ np.array([[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]]).T
    return 100 * np.cbrt(lms) @ np.array([[0.2104542553, 0.7936177850, -0.0040720468], [1.9779984951, -2.4285922050, 0.4505937099], [0.0259040371, 0.7827717662, -0.8086757660]]).T


@dataclass
class Grade:
    """A change of the whole picture, per channel: log(new) = lift + slope * log(old)."""

    lift: np.ndarray
    slope: np.ndarray

    def apply(self, lin: np.ndarray) -> np.ndarray:
        return np.exp(self.lift + self.slope * np.log(np.maximum(lin, 1e-5)))

    def then(self, other: "Grade") -> "Grade":
        return Grade(other.lift + other.slope * self.lift, other.slope * self.slope)

    def undo(self) -> "Grade":
        return Grade(-self.lift / self.slope, 1 / self.slope)

    def size(self) -> float:
        grey = np.repeat(GREYS[:, None], 3, 1)
        return float(np.linalg.norm(oklab(self.apply(grey)) - oklab(grey), axis=1).mean())


def fit_grade(before: np.ndarray, after: np.ndarray) -> Grade | None:
    lift, slope = np.zeros(3), np.ones(3)
    for c in range(3):
        # Nearly black and blown-out points say little about the grade.
        ok = (np.minimum(before[:, c], after[:, c]) > 0.004) & (np.maximum(before[:, c], after[:, c]) < 0.85)
        if ok.sum() < 30:
            return None
        x, y = np.log(before[ok, c]), np.log(after[ok, c])
        mid = np.median(x)
        a, b = np.median(y - x) + mid, 1.0
        for _ in range(8):
            err = y - (a + b * (x - mid))
            w = np.clip(1 - (err / max(4.5 * np.median(np.abs(err)), 1e-3)) ** 2, 0, None) ** 2
            wx, wy = (w * (x - mid)).sum() / w.sum(), (w * y).sum() / w.sum()
            var = (w * (x - mid - wx) ** 2).sum()
            b = (w * (x - mid - wx) * (y - wy)).sum() / max(var, 1e-9)
            a = wy - b * wx
        if not 0.3 < b < 3:
            return None  # not a grade: the points don't belong together
        lift[c], slope[c] = a - b * mid, b
    return Grade(lift, slope)


def grade_path(clip: Clip, tracks: motion.Tracks) -> dict[int, Grade] | None:
    """The grade at each sampled frame against the first, read from the same
    background points over and over, so a moving camera isn't a colour change."""
    out = {0: Grade(np.zeros(3), np.ones(3))}
    for a, b, then, now in tracks.spans:
        colours = []
        # Blur the same patch of the world in both, or a push-in reads as more contrast.
        zoom = float(np.clip(now.std() / then.std(), 0.5, 2)) if len(then) > 1 else 1.0
        for i, uv, blur in ((a, then, 3), (b, now, 3 * zoom)):
            img = cv2.GaussianBlur(linear(clip.small[i]).astype(np.float32), (0, 0), blur)
            h, w = img.shape[:2]
            xy = np.float32(uv * (w, h)).reshape(-1, 1, 2)
            colours.append(cv2.remap(img, xy, None, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)[:, 0] if len(xy) else np.zeros((0, 3)))
        step = fit_grade(*colours)
        if step is None:
            return None
        out[b] = out[a].then(step)
    return out


# ---- people -------------------------------------------------------------------


def head_of(figure: dict) -> list[float] | None:
    return figure["keypoints"].get("head") or figure["keypoints"].get("nose")


def must_show(figure: dict) -> bool:
    """Head well inside the picture. A mannequin with only an arm in view may or may not be found."""
    head = head_of(figure)
    return bool(figure["inFrame"] and head and all(0.03 <= c <= 0.97 for c in head))


def pair_up(vis: Vision, people: list[Person], figures: list[dict], faces: dict, min_cosine: float) -> dict[int, int]:
    """Person index to figure index: by face where it is recognised, else by who stands nearest."""
    gain = np.zeros((len(people), len(figures)))
    for p, person in enumerate(people):
        for f, fig in enumerate(figures):
            head, ref = head_of(fig), faces.get(fig["castId"])
            if head:
                gain[p, f] = max(0.0, 1 - math.dist(person.head, head))
            if ref is not None and person.embedding is not None:
                same = vis.cosine(ref, person.embedding)
                gain[p, f] += 2 + same if same >= min_cosine else 0
    if len(people) <= len(figures):
        options = (list(enumerate(o)) for o in itertools.permutations(range(len(figures)), len(people)))
    else:
        options = ([(p, f) for f, p in enumerate(o)] for o in itertools.permutations(range(len(people)), len(figures)))
    return dict(max(options, key=lambda pairs: sum(gain[p, f] for p, f in pairs), default=[]))


@dataclass
class Shot:
    """One sampled frame: who is on the stage, who was found, and who is who."""

    frame: int
    people: list[Person]
    figures: list[dict]  # mannequins in frame
    by_figure: dict[int, Person]  # figure id to person


def lasting(values: list[tuple[int, float]]) -> tuple[float, int]:
    """The highest level held for two samples in a row, and the worse of those
    frames. One odd reading isn't a fault."""
    if len(values) == 1:
        return values[0][1], values[0][0]
    a, b = max(zip(values, values[1:]), key=lambda ab: min(ab[0][1], ab[1][1]))
    return min(a[1], b[1]), max(a, b, key=lambda v: v[1])[0]


def per_person(check: str, shots: list[Shot], names: dict, limit: float, unit: str, read, missing: str, cast_only: bool) -> dict:
    """Runs `read(shot, figure, person)` for everyone in frame and reports the
    worst person. Passes only if everyone was read in at least half their shots."""
    values: dict[int, list] = {}
    due: dict[int, int] = {}
    for shot in shots:
        for fig in shot.figures:
            if (cast_only and fig["castId"] is None) or not must_show(fig):
                continue
            due[fig["id"]] = due.get(fig["id"], 0) + 1
            person = shot.by_figure.get(fig["id"])
            v = read(shot, fig, person) if person else None
            if v is not None:
                values.setdefault(fig["id"], []).append((shot.frame, v))
    if not due:
        return cant_tell(check, "Nobody from the cast is in frame on the stage." if cast_only else "Nobody is in frame on the stage.")
    worst = {f: lasting(v) for f, v in values.items()}
    detail = {names[f]: round(v, 3) for f, (v, _) in worst.items()}
    if worst:
        f, (value, frame) = max(worst.items(), key=lambda kv: kv[1][0])
        if value > limit:
            return measured(check, False, value=value, limit=limit, unit=unit, worst_frame=frame, who=names[f], detail=detail)
    unread = [names[f] for f, n in due.items() if len(values.get(f, [])) < max(2, n / 2)]
    if unread:
        return cant_tell(check, f"{missing}: {', '.join(unread)}.", detail)
    return measured(check, True, value=value, limit=limit, unit=unit, worst_frame=frame, who=names[f], detail=detail)


# ---- each check ---------------------------------------------------------------


def check_camera(cfg: dict, clip: Clip, tracks: motion.Tracks, stage: dict | None, why: str, plan_at: list[int], names: dict) -> tuple[list[dict], bool | None]:
    """The three camera results, and whether the planned move happened: True,
    False, or None when nobody can say. With no move planned it is True."""
    aspect = clip.width / clip.height
    background = [o == -1 for o in tracks.owner]
    frames = [stage["frames"][i] for i in plan_at] if stage else []
    cams = [f["camera"] for f in frames]
    lens = [motion.focal(c, aspect) for c in cams] or [1.4] * clip.count
    path = motion.add_up([motion.fit_step(p[m], q[m], aspect, f) for p, q, m, f in zip(tracks.p0, tracks.p1, background, lens)])
    if path is None:
        why = why or "Too little detail in the background to follow."
    # Farthest the picture gets from where it started, in frame widths.
    seen = None if path is None else float(np.linalg.norm(path, axis=1).max())
    moving = None if seen is None else seen >= cfg["camera_min_move"]
    if not stage:
        return [cant_tell(c, why) for c in CAMERA], moving or None
    if path is None:
        return [cant_tell(c, why) for c in CAMERA], None

    travels = motion.travel(cams) > cfg["camera_min_travel"]
    turn = motion.planned_background(cams, aspect)
    if travels:
        got, want, by = follow_people(tracks, frames, aspect, names)
    else:
        got, want, by = path, turn, "background"
    planned = 0.0 if want is None else float(np.linalg.norm(want, axis=1).max())
    still = float(seen) < cfg["camera_min_move"]
    turned = float(np.linalg.norm(turn, axis=1).max())
    window = max(3, round(clip.fps * 0.2)) | 1
    results = []

    if not travels and planned < cfg["camera_min_move"]:
        drift = np.linalg.norm(path - want, axis=1)
        w = int(drift.argmax())
        limit = cfg["camera_still_max_drift_percent"]
        results.append(measured(
            "camera_amount", 100 * drift[w] <= limit, value=100 * drift[w], limit=limit,
            unit="% of the width drifted, no move planned", worst_frame=w,
        ))  # fmt: skip
        results.append(cant_tell("camera_late", "No move is planned, so there is nothing to time."))
        fit = motion.Fit(1.0, 0.0, drift)
        happened = True
    elif want is None or planned < cfg["camera_min_move"]:
        if still and max(planned, turned) >= cfg["camera_min_move"]:
            fit, happened = motion.Fit(0.0, 0.0, np.zeros(clip.count)), False
            results.append(amount_result(cfg, clip, fit, turn, "whole picture"))
        else:
            happened = None if still else True
            why = "The camera travels, so its move can only be measured on people who stand still in frame for the whole take, and there is nobody to measure it on."
            if want is not None:
                why = "The camera travels, but the people hardly move in frame, and the stage doesn't know how far away the background is."
            return [cant_tell("camera_amount", why), cant_tell("camera_late", why), shake_result(cfg, path, None, window, still)], happened
    else:
        # A late start can hide at most half the clip.
        fit = motion.compare(got, want, clip.count // 2)
        happened = fit.amount >= cfg["camera_happened_min_percent"] / 100
        results.append(amount_result(cfg, clip, fit, want, by))
    if len(results) == 1:
        if not happened:
            results.append(cant_tell("camera_late", "Too little of the move happened to time it."))
        else:
            late = fit.late * 24 / clip.fps
            limit = cfg["camera_max_late_frames"]
            start = int(np.argmax(np.linalg.norm(want, axis=1) > 0.05 * planned))
            results.append(measured(
                "camera_late", abs(late) <= limit, value=late, limit=[-limit, limit], unit="frames late, at 24 a second",
                worst_frame=min(clip.count - 1, start), detail={"measured_on": by},
            ))  # fmt: skip
    planned_path = None if travels else motion.shifted(turn, fit.late) * fit.amount
    results.append(shake_result(cfg, path, planned_path, window, happened is False))
    return results, happened


def amount_result(cfg: dict, clip: Clip, fit: motion.Fit, want: np.ndarray, by: str) -> dict:
    """Fails on too little, too much, or a path that isn't the planned one."""
    percent, slack = 100 * fit.amount, cfg["camera_amount_max_error_percent"]
    size = np.linalg.norm(want, axis=1)
    off = 100 * fit.stray / size.max()
    w = int(off.argmax())
    detail = {"measured_on": by, "percent_of_move": round(percent, 1), "off_the_path_percent": round(float(off[w]), 1)}
    if abs(percent - 100) <= slack and off[w] > cfg["camera_max_stray_percent"]:
        return measured(
            "camera_amount", False, value=off[w], limit=cfg["camera_max_stray_percent"],
            unit="% of the move's size off the planned path", worst_frame=w, detail=detail,
        )  # fmt: skip
    return measured(
        "camera_amount", abs(percent - 100) <= slack, value=percent, limit=[100 - slack, 100 + slack],
        unit="% of the planned move", worst_frame=int(size.argmax()), detail=detail,
    )  # fmt: skip


def shake_result(cfg: dict, path: np.ndarray, planned: np.ndarray | None, window: int, stuck: bool) -> dict:
    if stuck:
        return cant_tell("camera_shake", "The planned camera move didn't happen, so a steady picture proves nothing.")
    shake = 100 * motion.jitter(path if planned is None else path - planned, window)
    limit = cfg["camera_max_shake_percent"]
    value = float(np.sqrt((shake[window // 2 : -(window // 2)] ** 2).mean()))
    return measured("camera_shake", value <= limit, value=value, limit=limit, unit="% of the width", worst_frame=int(shake.argmax()))


def follow_people(tracks: motion.Tracks, frames: list[dict], aspect: float, names: dict):
    """For a camera that travels: the measured and the planned path of everyone
    who stands still on the stage and stays in view, side by side."""
    cams = [f["camera"] for f in frames]
    got, want, who = [], [], []
    for n, first in enumerate(frames[0]["figures"]):
        figs = [f["figures"][n] for f in frames]
        if not all(f["inFrame"] for f in figs):
            continue
        joints = motion.standing_joints(cams, figs, aspect)
        if len(joints) < 4:
            continue
        uv = np.array([[f["keypoints"][j] for j in joints] for f in figs], float)
        plan, seen = [], []
        for t, (p, q, owner) in enumerate(zip(tracks.p0, tracks.p1, tracks.owner)):
            centre = uv[t].mean(0)
            mine = owner == first["id"]
            plan.append(motion.fit_step(uv[t], uv[t + 1], aspect, math.inf, centre, 4))
            seen.append(motion.fit_step(p[mine], q[mine], aspect, math.inf, centre, 8))
        plan, seen = motion.add_up(plan), motion.add_up(seen)
        if plan is not None and seen is not None:
            got.append(seen)
            want.append(plan)
            who.append(names[first["id"]])
    if not got:
        return None, None, ""
    return np.hstack(got), np.hstack(want), ", ".join(who)


def check_grade(cfg: dict, grades: dict[int, Grade] | None) -> dict:
    if grades is None:
        return cant_tell("grade", "Too little detail in the background to compare its colour over time.")
    sizes = {f: g.size() for f, g in grades.items()}
    worst = max(sizes, key=sizes.get)
    limit = cfg["grade_max_change"]
    return measured("grade", sizes[worst] <= limit, value=sizes[worst], limit=limit, unit="colour difference on grey", worst_frame=worst)


ZONES = {
    # Corners between two joints each: (from, to, how far along).
    "top": [("left_shoulder", "left_hip", 0.1), ("right_shoulder", "right_hip", 0.1), ("right_shoulder", "right_hip", 0.6), ("left_shoulder", "left_hip", 0.6)],
    "bottom": [("left_hip", "left_knee", 0.1), ("right_hip", "right_knee", 0.1), ("right_hip", "right_knee", 0.9), ("left_hip", "left_knee", 0.9)],
}
PATCH = 20


def clothes(img: np.ndarray, person: Person, zone: str, min_px: float) -> tuple[np.ndarray, float] | None:
    """The zone flattened to a small square in linear light, and its width."""
    h, w = img.shape[:2]
    corners = []
    for a, b, along in ZONES[zone]:
        if any(person.keypoints.get(k, (0, 0, 0))[2] < 0.5 for k in (a, b)):
            return None
        pa, pb = (np.array(person.keypoints[k][:2]) for k in (a, b))
        corners.append((pa + along * (pb - pa)) * (w, h))
    corners = np.float32(corners)
    if (corners < 0).any() or (corners >= (w, h)).any():
        return None
    wide = float(corners[0][0] - corners[1][0])
    if abs(wide) < min_px:
        return None
    square = np.float32([[0, 0], [PATCH, 0], [PATCH, PATCH], [0, PATCH]])
    flat = cv2.warpPerspective(cv2.GaussianBlur(img, (0, 0), max(0.8, abs(wide) / PATCH)), cv2.getPerspectiveTransform(corners, square), (PATCH, PATCH))
    return linear(flat), wide


def clothes_change(ref: np.ndarray, now: np.ndarray, grade: Grade) -> float | None:
    """How far the clothes changed beyond what the grade did to the whole
    picture. Compared in whichever of the two frames is darker, so noise in
    the dark isn't blown up."""
    if grade.apply(np.full(3, 0.18)).mean() < 0.18:
        ref = grade.apply(ref)
    else:
        now = grade.undo().apply(now)
    if np.median(np.maximum(ref, now).max(-1)) < 0.012:
        return None  # close to black: no colour left to judge
    a, b = oklab(ref), oklab(now)
    # Joints wobble by a few pixels, so take the best nearby alignment.
    m = 2
    core = a[m:-m, m:-m]
    moved = [b[y : y + PATCH - 2 * m, x : x + PATCH - 2 * m] - core for y, x in itertools.product(range(2 * m + 1), repeat=2)]
    shift = min(moved, key=lambda d: float(np.median(np.linalg.norm(d, axis=2))))
    # Folds and pose wobble change how light the cloth looks, spot by spot, far
    # more than its hue. So the shift of the more colourful half counts in
    # full, and lightness a quarter: enough to catch black turning white.
    colour = np.linalg.norm(core[..., 1:], axis=2)
    hue = np.linalg.norm(np.median(shift[colour >= np.median(colour)], 0)[1:])
    return float(max(hue, abs(np.median(shift[..., 0])) / 4))


def check_wardrobe(cfg: dict, clip: Clip, shots: list[Shot], grades: dict[int, Grade] | None, names: dict) -> dict:
    if grades is None:
        return cant_tell("wardrobe", "The grade of the whole picture couldn't be measured, so a change of clothes can't be told apart from it.")
    first: dict = {}

    def read(shot: Shot, fig: dict, person: Person) -> float | None:
        worst = None
        for zone in ZONES:
            patch = clothes(clip.full[shot.frame], person, zone, cfg["wardrobe_min_width_px"])
            if patch is None:
                continue
            now, wide = patch
            ref, ref_wide, ref_grade = first.setdefault((fig["id"], zone), (now, wide, grades[shot.frame]))
            size = shot_scale(person) / first.setdefault((fig["id"], "scale"), shot_scale(person))
            if not 0.6 < wide / ref_wide / size < 1.6:
                continue  # turned round: this is another side of the clothes
            change = clothes_change(ref, now, ref_grade.undo().then(grades[shot.frame]))
            if change is not None:
                worst = max(change, worst or 0.0)
        return worst

    return per_person("wardrobe", shots, names, cfg["wardrobe_max_change"], "colour difference beyond the grade", read, "Clothes not clearly in view for enough of the take", True)


def shot_scale(person: Person) -> float:
    k = person.keypoints
    top = np.add(k["left_shoulder"][:2], k["right_shoulder"][:2]) / 2
    return max(1e-3, abs(float((np.add(k["left_hip"][:2], k["right_hip"][:2]) / 2 - top)[1])))


def check_identity(cfg: dict, vis: Vision, shots: list[Shot], faces: dict, names: dict) -> dict:
    limit = cfg["identity_min_cosine"]
    scores: dict[int, list] = {}
    due: dict[int, int] = {}
    unread: dict[int, str] = {}
    for shot in shots:
        for fig in shot.figures:
            f = fig["id"]
            if fig["castId"] is None or not must_show(fig):
                continue
            due[f] = due.get(f, 0) + 1
            person = shot.by_figure.get(f)
            if faces.get(fig["castId"]) is None:
                unread[f] = f"no usable photo of {names[f]}"
            elif person is None or person.embedding is None:
                unread[f] = f"no face found for {names[f]}"
            elif person.face_box[2] < cfg["identity_min_face_px"]:
                unread[f] = f"{names[f]}'s face is only {person.face_box[2]:.0f} px wide"
            else:
                scores.setdefault(f, []).append((shot.frame, vis.cosine(faces[fig["castId"]], person.embedding)))
    if not due:
        return cant_tell("identity", "Nobody from the cast is in frame on the stage.")
    detail = {names[f]: {i: round(s, 3) for i, s in v} for f, v in scores.items()}
    if scores:
        # One bad reading isn't another face: it has to last two samples in a row.
        held = {f: lasting([(i, -s) for i, s in v]) for f, v in scores.items()}
        f, (low, frame) = max(held.items(), key=lambda kv: kv[1][0])
        low = -low
        if low < limit:
            frame, low = min(scores[f], key=lambda s: s[1])
            return measured("identity", False, value=low, limit=limit, unit="face match, at least", worst_frame=frame, who=names[f], detail=detail)
    short = [f for f, n in due.items() if len(scores.get(f, [])) < max(2, n / 2)]
    if short:
        return cant_tell("identity", "Not enough readable faces: " + "; ".join(unread[f] for f in short) + ".", detail)
    return measured("identity", True, value=low, limit=limit, unit="face match, at least", worst_frame=frame, who=names[f], detail=detail)


def check_people(cfg: dict, clip: Clip, shots: list[Shot]) -> dict:
    off, small = [], []
    for shot in shots:
        sure = [f for f in shot.figures if must_show(f)]
        n = len(shot.people)
        wrong = max(len(sure) - n, n - len(shot.figures), 0)
        off.append((shot.frame, wrong))
        if n < len(sure) and any(body_px(f, clip) < cfg["people_min_body_px"] for f in sure):
            small.append(shot.frame)
    detail = {s.frame: {"found": len(s.people), "on_stage": len(s.figures)} for s in shots}
    value, frame = lasting(off)
    if value and len(small) >= 2:
        return cant_tell("people", "People are too small in the picture to count.", detail)
    if value:
        # The worst frame is the first one where the wrong number shows.
        frame = next(f for f, v in off if v >= value)
    return measured("people", value == 0, value=value, limit=0, unit="people too many or too few", worst_frame=frame, detail=detail)


def body_px(figure: dict, clip: Clip) -> float:
    ys = [v for _, v in figure["keypoints"].values()]
    return (max(ys) - min(ys)) * clip.height


def check_marks(cfg: dict, clip: Clip, shots: list[Shot], names: dict) -> dict:
    up = clip.height / clip.width

    def read(shot: Shot, fig: dict, person: Person) -> float | None:
        found = {k: v[:2] for k, v in person.keypoints.items() if v[2] >= 0.5} | {"head": person.head}
        off = [
            math.hypot(found[k][0] - u, (found[k][1] - v) * up)
            for k, (u, v) in fig["keypoints"].items()
            if k in found and 0 <= u <= 1 and 0 <= v <= 1
        ]
        return 100 * float(np.median(off)) if len(off) >= 4 else None

    return per_person("marks", shots, names, cfg["marks_max_off_percent"], "% of the width off the mark", read, "Too few joints seen", False)


def check_frozen(cfg: dict, clip: Clip, cams: list[dict], followed: bool, late: float) -> dict:
    """The longest run of frames that barely differ from the one before, while
    the stage camera is moving. When it isn't, a freeze and a very still shot
    look the same once the video is compressed, so that is a can't tell."""
    grays = [cv2.cvtColor(f, cv2.COLOR_BGR2GRAY) for f in clip.small]
    change = [float(cv2.absdiff(a, b).mean()) for a, b in zip(grays, grays[1:])]
    quiet = [c < cfg["frozen_max_change"] for c in change]
    # Compressed video redraws the whole picture now and then, which shows as
    # one small change inside a freeze.
    for i in range(3, len(change) - 3):
        if change[i] < cfg["frozen_max_redraw"] and all(quiet[i - 3 : i]) and all(quiet[i + 1 : i + 4]):
            quiet[i] = True
    moves = [camera_steps(a, b) for a, b in zip(cams, cams[1:])] or [False] * len(change)
    # Waiting to start is a late move, not a freeze, and already has its own check.
    moves = [m and i >= late for i, m in enumerate(moves)]
    limit = cfg["frozen_max_frames"]
    best, end = longest_run([q and m for q, m in zip(quiet, moves)])
    still, _ = longest_run(quiet)
    if still > limit and (best <= limit or not followed):
        why = "the picture has too little detail to show a move" if best > limit else "no camera move is due then"
        return cant_tell("frozen", f"Nothing changes for {still} frames, but {why}, so it may not be a freeze.")
    # With no run at all, the frame closest to a repeat.
    worst = end - best + 1 if best else int(np.argmin(change)) + 1
    return measured("frozen", best <= limit, value=best, limit=limit, unit="repeated frames in a row", worst_frame=worst, detail={"smallest_change": round(min(change), 3)})


def longest_run(flags: list[bool]) -> tuple[int, int]:
    """Length of the longest run, and the frame it ends on."""
    run = best = end = 0
    for i, on in enumerate(flags, 1):
        run = run + 1 if on else 0
        if run > best:
            best, end = run, i
    return best, end


def camera_steps(a: dict, b: dict) -> bool:
    """Whether the stage camera visibly moves between two frames."""
    turn = max(abs(x - y) for x, y in zip(a["rotation"], b["rotation"]))
    return math.dist(a["position"], b["position"]) > 0.002 or turn > 0.0005 or abs(a["fov"] - b["fov"]) > 0.01


# ---- the whole take -------------------------------------------------------------


def stage_problem(stage: dict, clip: Clip, cfg: dict) -> str | None:
    """Why this stage can't be compared with this clip, or None."""
    if not stage.get("frames"):
        return stage.get("reason") or "The stage has no frames."
    seconds, planned = clip.seconds, stage["frameCount"] / stage["fps"]
    if abs(seconds - planned) > cfg["length_max_difference_seconds"]:
        return f"The take is {seconds:.1f} s but the stage is {planned:.1f} s."
    if abs(clip.width / clip.height / stage["aspect"] - 1) > cfg["aspect_max_difference"]:
        return f"The take is {clip.width}x{clip.height}, which isn't the shape of the stage recording."
    return None


def evaluate(vis: Vision, config: dict, video: str | Path, stage: dict, cast: dict[str, dict]) -> list[dict]:
    """`cast` maps a cast id to {"name", "photo"}; photo is a path, or None."""
    cfg = config["take"]
    clip = read_clip(video, cfg["samples_per_second"])
    problem = stage_problem(stage, clip, cfg)
    known = None if problem else stage
    plan_at = [min(len(stage["frames"]) - 1, round(t * stage["fps"])) for t in clip.times] if known else []

    faces: dict[str, np.ndarray] = {}
    for cast_id, member in cast.items():
        try:
            faces[cast_id] = vis.reference_embedding(member["photo"])
        except (RuntimeError, FileNotFoundError, KeyError, TypeError):
            pass  # reported by the identity check
    names = {
        f["id"]: cast.get(f["castId"], {}).get("name") or f["castId"] or f"mannequin {n + 1}"
        for n, f in enumerate(known["frames"][0]["figures"] if known else [])
    }

    shots = []
    d = config["detection"]
    for i in clip.samples:
        people = vis.detect_people(clip.full[i], d["pose_face_match_max_dist"], d["max_people"])
        figures = [f for f in known["frames"][plan_at[i]]["figures"] if f["inFrame"]] if known else []
        pairs = pair_up(vis, people, figures, faces, cfg["identity_min_cosine"])
        shots.append(Shot(i, people, figures, {figures[f]["id"]: people[p] for p, f in pairs.items()}))

    grays = [cv2.cvtColor(f, cv2.COLOR_BGR2GRAY) for f in clip.small]
    owners = {s.frame: {p: f for f, who in s.by_figure.items() for p, q in enumerate(s.people) if q is who} for s in shots}
    tracks = motion.track(grays, clip.samples, {s.frame: s.people for s in shots}, owners)
    grades = grade_path(clip, tracks)

    camera, happened = check_camera(cfg, clip, tracks, known, problem or "", plan_at, names)
    results = [*camera, check_grade(cfg, grades)]
    if known:
        results += [
            check_wardrobe(cfg, clip, shots, grades, names),
            check_identity(cfg, vis, shots, faces, names),
            check_people(cfg, clip, shots),
            check_marks(cfg, clip, shots, names),
        ]
    else:
        results += [cant_tell(c, problem) for c in ("wardrobe", "identity", "people", "marks")]
    followed = camera[-1]["result"] != CANT_TELL or happened is False
    results.append(check_frozen(cfg, clip, [known["frames"][i]["camera"] for i in plan_at] if known else [], followed, camera[1]["value"] or 0))

    # A take that never moved keeps its colours and faces by standing still.
    if happened is not True:
        why = "The planned camera move didn't happen, and holding still is an easy way to keep this." if happened is False else "Nobody can say if the planned camera move happened, and holding still is an easy way to keep this."
        results = [cant_tell(r["check"], why, r) if r["check"] in ("grade", "wardrobe", "identity") and r["result"] == PASS else r for r in results]
    return results
