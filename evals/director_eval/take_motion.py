"""How the picture moves, and how the stage says it should have moved.

Points are (u, v), 0..1 from the top left. Motion is measured in frame widths
so a take of any size compares with the stage.

What the stage can predict depends on the move:
- The camera only turns or zooms: every still thing in the background has one
  known path, however far away it is. The background is the measure.
- The camera travels: how far a thing shifts depends on its distance, and a
  take has none for its background. Only the mannequins' distances are known,
  so the people are the measure.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

import cv2
import numpy as np

SPREAD = 0.25  # turns roll and zoom into a shift: how far they move a point a quarter of the width out


@dataclass
class Tracks:
    """Points followed from frame to frame. owner -1 is background, else a figure id."""

    p0: list[np.ndarray] = field(default_factory=list)  # one array per pair of frames
    p1: list[np.ndarray] = field(default_factory=list)
    owner: list[np.ndarray] = field(default_factory=list)
    spans: list[tuple] = field(default_factory=list)  # (from, to, points then, points now) for background, sample to sample


def person_area(person, w: int, h: int, grow: float) -> np.ndarray | None:
    """Rough outline of a detected person in pixels, grown by some face widths."""
    pts = [(x * w, y * h) for x, y, v in person.keypoints.values() if v >= 0.5]
    pts.append((person.head[0] * w, person.head[1] * h))
    if len(pts) < 5:
        return None
    mask = np.zeros((h, w), np.uint8)
    cv2.fillConvexPoly(mask, cv2.convexHull(np.float32(pts)).astype(np.int32), 255)
    xs = [p[0] for p in pts]
    r = int((max(xs) - min(xs)) * grow)
    return cv2.dilate(mask, np.ones((2 * r + 1, 2 * r + 1), np.uint8)) if r > 0 else mask


def track(grays: list[np.ndarray], samples: list[int], people: dict[int, list], owners: dict[int, dict[int, int]]) -> Tracks:
    """Follows corners through the clip, picking new ones at every sampled frame."""
    h, w = grays[0].shape
    size = np.float32([w, h])
    out = Tracks()
    for a, b in zip(samples, samples[1:]):
        background = np.full((h, w), 255, np.uint8)
        seeds, own = [], []
        for i, person in enumerate(people[a]):
            around = person_area(person, w, h, 0.4)
            if around is not None:
                background[around > 0] = 0
        for i, person in enumerate(people[a]):
            body = person_area(person, w, h, 0.0)
            if body is None or i not in owners[a]:
                continue
            q = cv2.goodFeaturesToTrack(grays[a], 80, 0.01, 4, mask=body)
            if q is not None:
                seeds.append(q)
                own.append(np.full(len(q), owners[a][i]))
        # A floor on corner strength, so noise on a blank wall isn't followed.
        q = cv2.goodFeaturesToTrack(grays[a], 400, 0.01, 7, mask=background)
        if q is not None:
            strength = cv2.cornerMinEigenVal(cv2.GaussianBlur(grays[a], (0, 0), 1.5), 5)
            q = q[[strength[int(y), int(x)] > 2e-5 for x, y in q[:, 0]]]
            seeds.append(q)
            own.append(np.full(len(q), -1))
        p = np.concatenate(seeds).astype(np.float32) if seeds else np.zeros((0, 1, 2), np.float32)
        owner = np.concatenate(own) if own else np.zeros(0, int)
        start = p.copy()
        for t in range(a, b):
            if len(p):
                q, ok, _ = cv2.calcOpticalFlowPyrLK(grays[t], grays[t + 1], p, None, winSize=(21, 21), maxLevel=4)
                inside = ((q[:, 0] >= 0) & (q[:, 0] < size)).all(1)
                keep = (ok.ravel() == 1) & inside
                p, q, owner, start = p[keep], q[keep], owner[keep], start[keep]
            else:
                q = p
            out.p0.append(p[:, 0] / size)
            out.p1.append(q[:, 0] / size)
            out.owner.append(owner)
            p = q
        bg = owner == -1
        out.spans.append((a, b, start[bg, 0] / size, p[bg, 0] / size))
    return out


def fit_step(p0: np.ndarray, p1: np.ndarray, aspect: float, focal: float, centre=(0.5, 0.5), min_points: int = 20) -> np.ndarray | None:
    """One frame's motion as [sideways, up-down, roll, zoom], ignoring points
    that disagree with the rest. With a focal length (in frame widths) it fits
    a camera turning and zooming; with infinity, a flat picture moving."""
    if len(p0) < min_points:
        return None
    to = lambda p: (p - centre) / (1, aspect)
    a, b = to(p0), to(p1)
    x, y = ((a + b) / 2).T
    d = b - a
    one, zero = np.ones_like(x), np.zeros_like(x)
    k = 0.0 if math.isinf(focal) else 1 / focal**2
    A = np.stack([np.stack([one + k * x * x, k * x * y, -y, x], 1), np.stack([k * x * y, one + k * y * y, x, y], 1)], 1)
    fit = np.r_[np.median(d, 0), 0, 0]
    keep = np.ones(len(x), bool)
    for _ in range(12):
        err = np.linalg.norm(d - A @ fit, axis=1)
        reach = max(3 * 1.48 * np.median(err), 0.0007)  # never tighter than about half a pixel
        weight = np.clip(1 - (err / reach) ** 2, 0, None)
        keep = weight > 0
        if keep.sum() < min_points / 2:
            return None
        s = np.repeat(weight, 2)
        fit = np.linalg.lstsq(A.reshape(-1, 4) * s[:, None], d.reshape(-1) * s, rcond=None)[0]
    # Fewer than a third agreeing means there is no single motion to report.
    return fit * (1, 1, SPREAD, SPREAD) if keep.mean() >= 0.33 else None


def add_up(steps: list[np.ndarray | None]) -> np.ndarray | None:
    """Steps to a path from the first frame. One unread step in ten may be filled in."""
    good = [i for i, s in enumerate(steps) if s is not None]
    if len(good) < 0.9 * len(steps) or not good:
        return None
    s = np.stack([np.interp(range(len(steps)), good, [steps[i][c] for i in good]) for c in range(4)], 1)
    return np.vstack([np.zeros(4), np.cumsum(s, 0)])


# ---- what the stage says ------------------------------------------------------


def rotation(r) -> np.ndarray:
    """three.js Euler order XYZ, camera to world."""
    (cx, sx), (cy, sy), (cz, sz) = ((math.cos(a), math.sin(a)) for a in r)
    return (
        np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]])
        @ np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
        @ np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]])
    )


def focal(cam: dict, aspect: float) -> float:
    """Focal length in frame widths."""
    return 0.5 / math.tan(math.radians(cam["fov"]) / 2) / aspect


def rays(cam: dict, uv: np.ndarray, aspect: float) -> np.ndarray:
    f = focal(cam, aspect)
    d = np.stack([(uv[:, 0] - 0.5) / f, (0.5 - uv[:, 1]) / aspect / f, -np.ones(len(uv))], 1)
    return d @ rotation(cam["rotation"]).T


def project(cam: dict, directions: np.ndarray, aspect: float) -> np.ndarray:
    """Directions from the camera, in the world, to (u, v)."""
    c = directions @ rotation(cam["rotation"])
    f = focal(cam, aspect)
    return np.stack([0.5 - f * c[:, 0] / c[:, 2], 0.5 + f * aspect * c[:, 1] / c[:, 2]], 1)


def travel(cams: list[dict]) -> float:
    pos = np.array([c["position"] for c in cams])
    return float(np.linalg.norm(pos - pos[0], axis=1).max())


def planned_background(cams: list[dict], aspect: float) -> np.ndarray:
    """The path of a background seen by a camera that only turns and zooms."""
    g = np.linspace(0.1, 0.9, 7)
    grid = np.stack(np.meshgrid(g, g), -1).reshape(-1, 2)
    steps = [
        fit_step(grid, project(b, rays(a, grid, aspect), aspect), aspect, (focal(a, aspect) + focal(b, aspect)) / 2)
        for a, b in zip(cams, cams[1:])
    ]
    return add_up(steps)


def standing_joints(cams: list[dict], figures: list[dict], aspect: float) -> list[str]:
    """Joints of one figure that stay put in the world for the whole clip. If
    the mannequin walks, its motion on screen isn't only the camera's."""
    names = set.intersection(*(set(f["keypoints"]) for f in figures))
    out = []
    for name in sorted(names):
        uv = np.array([f["keypoints"][name] for f in figures], float)
        d = np.concatenate([rays(c, p[None], aspect) for c, p in zip(cams, uv)])
        d /= np.linalg.norm(d, axis=1, keepdims=True)
        off = np.eye(3) - d[:, :, None] * d[:, None, :]
        pos = np.array([c["position"] for c in cams], float)
        point = np.linalg.lstsq(off.sum(0), (off @ pos[:, :, None]).sum(0)[:, 0], rcond=None)[0]
        back = np.concatenate([project(c, (point - q)[None], aspect) for c, q in zip(cams, pos)])
        if np.abs(back - uv).max() < 0.005:
            out.append(name)
    return out


# ---- comparing the two --------------------------------------------------------


@dataclass
class Fit:
    amount: float  # 1.0 is the whole planned move
    late: float  # frames
    stray: np.ndarray  # per frame, distance from the planned path once amount and lateness are allowed for


def shifted(path: np.ndarray, late: float) -> np.ndarray:
    n = np.arange(len(path))
    return np.stack([np.interp(n - late, n, path[:, c]) for c in range(path.shape[1])], 1)


def compare(measured: np.ndarray, plan: np.ndarray, max_late: int) -> Fit:
    """Fits how much of the move happened and how late, together: fitted one
    at a time, a late move reads as a short one."""
    best = None
    for late in np.arange(-max_late, max_late + 0.5, 0.5):
        p = shifted(plan, late)
        p = p - p[0]
        power = (p * p).sum()
        amount = float((p * measured).sum() / power) if power > 1e-12 else 0.0
        err = float(((measured - amount * p) ** 2).sum())
        if best is None or err < best[0] - 1e-12:
            best = (err, amount, float(late), p)
    _, amount, late, p = best
    return Fit(amount, late, np.linalg.norm(measured - amount * p, axis=1))


def jitter(path: np.ndarray, window: int) -> np.ndarray:
    """What is left of a path after smoothing it, frame by frame; the ends are dropped."""
    half = window // 2
    k = np.ones(window) / window
    rest = np.stack([path[half:-half, c] - np.convolve(path[:, c], k, "valid") for c in (0, 1)], 1)
    return np.pad(np.linalg.norm(rest, axis=1), half)
