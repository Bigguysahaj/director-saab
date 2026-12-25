"""Builds the short clips and stage data for the take_* cases, at run time.

A real AI still is hung as a flat picture in a 3D world and filmed by a
virtual camera, so the camera path, every joint and every fault are known
exactly. Nothing is committed: clips go to evals/.out/takes/. The same case
always gives the same frames.

What this can't show: the picture is flat, so there is no parallax, and the
people never move.
"""

from __future__ import annotations

import json
import math
from pathlib import Path

import cv2
import numpy as np

FIXTURES = Path(__file__).resolve().parent
STILL = FIXTURES / "images" / "screen_test_output_2026-09-25.jpg"
STILL_WITHOUT_CAST_2 = FIXTURES / "images" / "synthetic_output_missing_person.jpg"
STAGE = FIXTURES / "stage" / "stage_synth_matched.json"  # joints, in pixels of the still
CAST_IDS = ("cast-1", "cast-2")

FPS, FRAMES = 24, 48
FOV = 30.0  # vertical degrees
PX_PER_UNIT = 300.0  # still pixels per stage unit
DRESS_BOX = (500, 225, 648, 680)  # Cast 2's dress in the still: x0, y0, x1, y1

# Each move: where the camera is aimed in the still and how many still pixels
# wide its view is, at the start and at the end. A pan turns the camera on the
# spot; a push-in moves it closer; "both" does both at once.
MOVES = {
    "pan": ((640, 352, 1150), (860, 352, 1150)),
    "push": ((720, 358, 1240), (720, 340, 960)),
    "both": ((650, 355, 1200), (790, 340, 960)),
    "still": ((720, 355, 1200), (720, 355, 1200)),
    "faces": ((665, 150, 300), (690, 150, 300)),  # too close to see any clothes
}


def camera_path(move: str, progress: np.ndarray, aspect: float) -> list[dict]:
    """The stage camera for each frame, given how far along the move it is."""
    (x0, y0, w0), (x1, y1, w1) = MOVES[move]
    dist = lambda w: w / aspect / PX_PER_UNIT / 2 / math.tan(math.radians(FOV / 2))
    W, H = still_size()
    out = []
    for p in progress:
        y = y0 + p * (y1 - y0)
        # Stands level with the start of the move and turns towards the target.
        z = dist(w0) + p * (dist(w1) - dist(w0))
        yaw = -math.atan2(p * (x1 - x0) / PX_PER_UNIT, z)
        out.append({"position": [(x0 - W / 2) / PX_PER_UNIT, (H / 2 - y) / PX_PER_UNIT, z], "rotation": [0.0, yaw, 0.0], "fov": FOV})
    return out


def still_size() -> tuple[int, int]:
    return tuple(json.loads(STAGE.read_text())["image_size"])


def view_matrix(cam: dict, aspect: float) -> np.ndarray:
    """3x3 matrix taking a pixel of the still to (u, v) in the frame, 0..1."""
    W, H = still_size()
    yaw = cam["rotation"][1]
    c, s = math.cos(yaw), math.sin(yaw)
    to_camera = np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]]).T
    # Pixel (x, y) sits at ((x - W/2)/k, (H/2 - y)/k, 0) in the world.
    world = np.array([[1 / PX_PER_UNIT, 0, -W / 2 / PX_PER_UNIT], [0, -1 / PX_PER_UNIT, H / 2 / PX_PER_UNIT], [0, 0, 0]])
    world[:, 2] -= cam["position"]
    f = 0.5 / math.tan(math.radians(cam["fov"] / 2))
    project = np.array([[f / aspect, 0, -0.5], [0, -f, -0.5], [0, 0, -1]])  # looks down its own -Z
    return project @ to_camera @ world


def apply(m: np.ndarray, x: float, y: float) -> list[float]:
    a, b, c = m @ (x, y, 1.0)
    return [float(a / c), float(b / c)]


def stage_json(cams: list[dict], aspect: float, figures: bool, moved: dict[str, float]) -> dict:
    """`moved` puts a mannequin that far sideways, as a fraction of the frame."""
    joints = json.loads(STAGE.read_text())["figures"] if figures else []
    frames = []
    for i, cam in enumerate(cams):
        m = view_matrix(cam, aspect)
        figs = []
        for n, (fig, cast_id) in enumerate(zip(joints, CAST_IDS)):
            kp = {k: apply(m, *p) for k, p in fig["keypoints"].items() if p is not None}
            kp = {k: [u + moved.get(cast_id, 0.0), v] for k, (u, v) in kp.items()}
            seen = any(0 <= u <= 1 and 0 <= v <= 1 for u, v in kp.values())
            figs.append({"id": n + 1, "castId": cast_id, "inFrame": seen, "keypoints": kp})
        frames.append({"index": i, "time": i / FPS, "camera": cam, "figures": figs})
    return {"schema": "director-stage-frames/v1", "fps": FPS, "frameCount": len(cams), "aspect": aspect, "frames": frames}


def darken(img: np.ndarray, stops: float) -> np.ndarray:
    """Less light, as a camera would see it: a gain on linear light."""
    v = img / 255.0
    lin = np.where(v <= 0.04045, v / 12.92, ((v + 0.055) / 1.055) ** 2.4) * 2.0**-stops
    return np.where(lin <= 0.0031308, lin * 12.92, 1.055 * lin ** (1 / 2.4) - 0.055) * 255


def shift_dress(img: np.ndarray, degrees: float) -> np.ndarray:
    hsv = cv2.cvtColor(np.float32(img) / 255, cv2.COLOR_BGR2HSV)
    x0, y0, x1, y1 = DRESS_BOX
    part = hsv[y0:y1, x0:x1]
    red = ((part[..., 0] < 20) | (part[..., 0] > 335)) & (part[..., 1] > 0.35)
    part[..., 0] = np.where(red, (part[..., 0] + degrees) % 360, part[..., 0])
    return cv2.cvtColor(hsv, cv2.COLOR_HSV2BGR) * 255.0


def build(clip: dict, out: Path, seed: int = 1) -> tuple[Path, dict]:
    """Writes one clip and its stage data. Returns the video and the stage."""
    rng = np.random.default_rng(seed)
    dmg = clip.get("damage", {})
    W, H = clip.get("size", (960, 540))
    ramp = np.linspace(0, 1, FRAMES)
    plan = ramp * ramp * (3 - 2 * ramp)  # eases in and out
    actual = plan.copy()
    if "late_frames" in dmg:
        n = dmg["late_frames"]
        actual = np.concatenate([np.zeros(n), plan[: FRAMES - n]])
    actual = actual * dmg.get("move_amount", 1.0)

    planned = camera_path(clip["move"], plan, W / H)
    filmed = camera_path(clip["move"], actual, W / H)
    still = cv2.imread(str(STILL)).astype(np.float32)
    without = cv2.imread(str(STILL_WITHOUT_CAST_2)).astype(np.float32)
    frames = []
    for i, cam in enumerate(filmed):
        img = without if i >= dmg.get("cast_2_gone_from", FRAMES) else still
        if "dress_hue" in dmg:
            img = shift_dress(img, dmg["dress_hue"] * ramp[i])
        m = np.diag([W, H, 1.0]) @ view_matrix(cam, W / H)
        if "shake_px" in dmg:
            dx, dy = rng.normal(0, dmg["shake_px"], 2)
            m = np.array([[1, 0, dx], [0, 1, dy], [0, 0, 1]]) @ m
        img = cv2.warpPerspective(img, m, (W, H), flags=cv2.INTER_AREA, borderMode=cv2.BORDER_REFLECT)
        if clip.get("blank"):
            img = np.full((H, W, 3), 150, np.float32)
        if "darker_stops" in dmg:
            img = darken(np.clip(img, 0, 255), dmg["darker_stops"] * ramp[i])
        warm = dmg.get("warmer", 0) * ramp[i]
        img = img * np.float32([1 - warm, 1, 1 + warm]) + clip.get("grain", 2) * rng.standard_normal((H, W, 1), np.float32)
        frames.append(np.clip(np.rint(img), 0, 255).astype(np.uint8))
    if dmg.get("one_frame"):
        frames = [frames[0]] * FRAMES
    if "freeze" in dmg:
        start, n = dmg["freeze"]
        frames[start : start + n] = [frames[start]] * n

    out.mkdir(parents=True, exist_ok=True)
    video = out / "clip.mp4"
    writer = cv2.VideoWriter(str(video), cv2.VideoWriter_fourcc(*"mp4v"), FPS, (W, H))
    if not writer.isOpened():
        raise RuntimeError(f"cannot write {video}")
    for f in frames:
        if clip.get("compression") == "heavy":
            # The video writer has no quality setting, so squeeze each frame first.
            f = cv2.imdecode(cv2.imencode(".jpg", f, [cv2.IMWRITE_JPEG_QUALITY, 40])[1], cv2.IMREAD_COLOR)
        writer.write(f)
    writer.release()

    if clip.get("no_stage"):
        stage = {"schema": "director-stage-frames/v1", "frames": None, "reason": "This take has no stage.json."}
    else:
        stage = stage_json(planned, W / H, not clip.get("blank"), clip.get("stage_moved", {}))
    (out / "stage_frames.json").write_text(json.dumps(stage))
    return video, stage
