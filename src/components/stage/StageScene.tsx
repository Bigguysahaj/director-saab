"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { OrbitControls, PerspectiveCamera, ContactShadows, TransformControls } from "@react-three/drei";
import * as THREE from "three";
import {
  DEFAULT_POSE,
  KEYFRAME_EPSILON,
  TIMELINE_DURATION,
  type JointKey,
  type MannequinPose,
  type SceneObject,
  type Vec3,
} from "./types";
import { applyCameraMove, deleteKeyframeNear, interpolatePose, interpolateTransform, upsertKeyframe } from "./keyframes";
import { useStageUndo } from "./useStageUndo";
import { SCENE_SCHEMA, parseScene, removeObject } from "./scene";
import { IDLE, recorderReducer, type RecorderAction, type RecorderMode, type RecorderState } from "./recorderState";
import { PosePanel, JOINT_LABELS } from "./PosePanel";
import { Timeline } from "./Timeline";
import { CastPanel } from "./CastPanel";
import { castColourPatches, pickFreeColour } from "@/lib/stageCast";
import { loadCast, updateMember } from "@/lib/cast";
import { DEFAULT_MANNEQUIN_COLOR, STAGE_PALETTE } from "@/lib/stageColors";
import { JOINTS, resolvePose } from "@/lib/poses/model";
import { projectStageKeypoints, type StageMannequin } from "@/lib/stageKeypoints";
import { fitAspect, pickRecorderMimeType } from "@/lib/videoReference";
import { Inventory } from "./Inventory";
import {
  HoldMoveAnimator,
  WhipMoveAnimator,
  FlyController,
  MOVE_KEYS,
  MOVE_ROWS,
  MOVE_SHORT_LABELS,
  WHIP_ROWS,
  WHIP_SHORT_LABELS,
  WHIP_PAN_ANGLE_DEG,
  WHIP_DOLLY_FACTOR,
  MIN_DOLLY_DIST,
  MAX_DOLLY_DIST,
  type MoveKind,
  type WhipKind,
  type HoldState,
  type WhipState,
} from "./cameraMoves";
import { SceneContents } from "./SceneContents";
import { BACKDROP_COLOR, type Backdrop } from "./backdrop";
import { DEFAULT_SIZE, DEFAULT_FOV, PURSE_SIZE } from "./sceneDefaults";
import { saveStageSnapshot, stageLayoutKey } from "@/lib/stageSnapshots";

const PALETTE = STAGE_PALETTE.map((c) => c.hex);
// Handbag scale next to the ~1.75-unit mannequin.
// Opt-in "+ Keypoints" toggle: when on, Capture photo also downloads the eval
// keypoint JSON (evals/). Off by default so a normal capture is just the PNG.
// Read through useSyncExternalStore (same approach as usePoseLibrary) since the
// toggle is server-rendered DOM; falls back to memory if storage is blocked.
const EXPORT_KEYPOINTS_KEY = "director-stage-export-keypoints";
const EXPORT_KEYPOINTS_CHANGED = "director-stage-export-keypoints-changed";
let exportKeypointsFallback = false;
function subscribeExportKeypoints(notify: () => void) {
  window.addEventListener(EXPORT_KEYPOINTS_CHANGED, notify);
  return () => window.removeEventListener(EXPORT_KEYPOINTS_CHANGED, notify);
}
function readExportKeypoints(): boolean {
  try {
    return localStorage.getItem(EXPORT_KEYPOINTS_KEY) === "1";
  } catch {
    return exportKeypointsFallback;
  }
}
function writeExportKeypoints(on: boolean) {
  exportKeypointsFallback = on;
  try {
    localStorage.setItem(EXPORT_KEYPOINTS_KEY, on ? "1" : "0");
  } catch {
    // storage unavailable — the in-memory fallback carries it for this session
  }
  window.dispatchEvent(new Event(EXPORT_KEYPOINTS_CHANGED));
}

// Static layout to start from. Y on the box/ball props is each shape's own
// half-height/radius so it sits flush on the floor.
const INITIAL_OBJECTS: SceneObject[] = [
  { id: 0, kind: "box", position: [-1.4, 0.4, 0.6], rotation: [0, 0, 0], color: PALETTE[0], size: 0.8 },
  { id: 1, kind: "ball", position: [-0.4, 0.5, -0.5], rotation: [0, 0, 0], color: PALETTE[1], size: 0.5 },
  { id: 2, kind: "box", position: [0.5, 0.4, 0.8], rotation: [0, 0, 0], color: PALETTE[2], size: 0.8 },
  { id: 3, kind: "ball", position: [1.4, 0.5, -0.2], rotation: [0, 0, 0], color: PALETTE[3], size: 0.5 },
  { id: 4, kind: "box", position: [-0.9, 0.4, -1.2], rotation: [0, 0, 0], color: PALETTE[4], size: 0.8 },
  { id: 5, kind: "ball", position: [0.9, 0.5, 1.1], rotation: [0, 0, 0], color: PALETTE[0], size: 0.5 },
  { id: 6, kind: "light", position: [-3, 0, 1.5], rotation: [0, 0.6, 0] },
  { id: 7, kind: "light", position: [3, 0, 1.5], rotation: [0, -0.6, 0] },
  { id: 8, kind: "camera", position: [-2.5, 1.6, 1], rotation: [-0.22, -1.19, 0], fov: DEFAULT_FOV },
];

/** Advances the timeline playhead while playing. A plain useFrame instead of
 * a setInterval/rAF loop of its own, and reads isPlaying/duration straight
 * from props (refreshed every render) rather than a ref, since every
 * playhead tick already causes a React re-render anyway (the Timeline UI
 * needs it), so there's no stale-closure concern to dodge here — unlike
 * HoldMoveAnimator above, which deliberately avoids per-frame React state. */
function PlaybackDriver({ isPlaying, duration, onFrame }: { isPlaying: boolean; duration: number; onFrame: (delta: number) => void }) {
  useFrame((_, delta) => {
    if (!isPlaying) return;
    onFrame(Math.min(delta, duration));
  });
  return null;
}

/** Bottom-right readout of the selected object's live transform (or, in
 * Pose mode, the active joint's rotation). */
function TransformReadout({ mode, position, rotation, label }: { mode: "translate" | "rotate"; position: Vec3; rotation: Vec3; label?: string }) {
  if (mode === "translate") {
    const [x, y, z] = position;
    return (
      <p className="text-[10px] uppercase tracking-[0.15em] text-fg-faint">
        x {x.toFixed(2)} · y {y.toFixed(2)} · z {z.toFixed(2)}
      </p>
    );
  }
  const [rx, ry, rz] = rotation.map((r) => THREE.MathUtils.radToDeg(r));
  return (
    <p className="text-[10px] uppercase tracking-[0.15em] text-fg-faint">
      {label ? `${label} — ` : ""}pitch {rx.toFixed(0)}° · yaw {ry.toFixed(0)}° · roll {rz.toFixed(0)}°
    </p>
  );
}

/** Reads the project's saved layout on mount. Safe as a `useState` lazy initializer
 * (rather than an effect) because none of the objects it returns changes
 * any server-rendered DOM — the 3D content is drawn imperatively onto a
 * <canvas>, not diffed HTML, so there's no hydration mismatch to avoid by
 * deferring this to an effect. */
function loadSavedObjects(projectId: string): SceneObject[] {
  if (typeof window === "undefined") return INITIAL_OBJECTS;
  try {
    const saved = localStorage.getItem(stageLayoutKey(projectId));
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // corrupted or inaccessible storage — fall back to the default layout
  }
  return INITIAL_OBJECTS;
}

/** Resolves after `n` animation frames — used to give a camera-swap a
 * moment to actually render before we grab a photo/start recording from it. */
function waitFrames(n: number): Promise<void> {
  return new Promise((resolve) => {
    let count = 0;
    function tick() {
      count++;
      if (count >= n) resolve();
      else requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  });
}

// Vertical Shorts frame; Seedance renders 9:16 at 480×854 / 720×1280.
const FRAME_ASPECT = 9 / 16;

/** Waits (up to ~1 s) for the canvas's pixel buffer to reach `aspect`. The
 * renderer resizes from a ResizeObserver, so the first frames after the
 * frame lock applies can still be the old shape. */
async function waitForCanvasAspect(canvas: HTMLCanvasElement, aspect: number) {
  for (let i = 0; i < 60; i++) {
    if (canvas.height > 0 && Math.abs(canvas.width / canvas.height / aspect - 1) < 0.005) break;
    await waitFrames(1);
  }
  // A couple more so the resized buffer has a rendered frame in it.
  await waitFrames(2);
}

/** Works on one project throughout, even if the active one is switched in another tab. */
export function StageScene({ projectId }: { projectId: string }) {
  const { objects, edit: editObjects } = useStageUndo(() => loadSavedObjects(projectId));
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [gizmoMode, setGizmoMode] = useState<"translate" | "rotate" | "pose">("translate");
  const [activeJoint, setActiveJoint] = useState<JointKey | null>("leftArm");
  const [newSize, setNewSize] = useState(0.8);
  const [newLength, setNewLength] = useState(0.8);
  const [newBreadth, setNewBreadth] = useState(0.8);
  const [lookingThrough, setLookingThrough] = useState(false);
  const [dragLookEnabled, setDragLookEnabled] = useState(false);
  // One lifecycle for the recorder; the ref mirrors it so async handlers
  // read the current phase rather than a stale render.
  const [recorder, setRecorder] = useState<RecorderState>(IDLE);
  const recorderRef = useRef<RecorderState>(IDLE);
  const dispatchRecorder = (action: RecorderAction) => {
    recorderRef.current = recorderReducer(recorderRef.current, action);
    setRecorder(recorderRef.current);
  };
  // Bumped to cancel an arming that is still waiting on frames.
  const armToken = useRef(0);
  // Letterboxes camera view to a centred 9:16 frame and sizes the canvas to
  // it, so photos and recordings come out as real 9:16 pixels.
  const [frameLock, setFrameLock] = useState(false);
  const [stageSize, setStageSize] = useState<{ width: number; height: number } | null>(null);
  const [recorderNotice, setRecorderNotice] = useState<string | null>(null);
  const [inventoryOpen, setInventoryOpen] = useState(false);
  const [castOpen, setCastOpen] = useState(false);
  const [orbitCamera, setOrbitCamera] = useState<THREE.PerspectiveCamera | null>(null);
  const [backdrop, setBackdrop] = useState<Backdrop>({ kind: "plain" });
  // Session-only: the object URL dies with the tab, so the image isn't persisted.
  useEffect(() => {
    if (backdrop.kind !== "image") return;
    return () => URL.revokeObjectURL(backdrop.url);
  }, [backdrop]);
  const exportKeypoints = useSyncExternalStore(subscribeExportKeypoints, readExportKeypoints, () => false);
  const [cameraMovesOpen, setCameraMovesOpen] = useState(false);
  // Mirrors holdRef for UI highlighting only — the physics itself never
  // reads this, so it doesn't need to update every frame.
  const [activeHoldKind, setActiveHoldKind] = useState<MoveKind | null>(null);
  // Mirrors whipRef for UI highlighting only, same reasoning as activeHoldKind.
  const [activeWhipKind, setActiveWhipKind] = useState<WhipKind | null>(null);
  const [playheadTime, setPlayheadTime] = useState(0);
  // Latest playhead for window-level handlers that may hold a stale closure.
  const playheadRef = useRef(0);
  playheadRef.current = playheadTime;
  const [isPlaying, setIsPlaying] = useState(false);

  const canvasEl = useRef<HTMLCanvasElement | null>(null);
  const stageEl = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = stageEl.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      setStageSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const mediaRecorder = useRef<MediaRecorder | null>(null);
  const recordedChunks = useRef<Blob[]>([]);
  const cameraFovRef = useRef<THREE.PerspectiveCamera | null>(null);
  const holdRef = useRef<HoldState | null>(null);
  const whipRef = useRef<WhipState | null>(null);

  function downloadBlob(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function capturePhoto() {
    // No canvas until the renderer is created (onCreated) — bail before
    // switching views, or an early click strands you in camera view.
    if (!cameraObj || !canvasEl.current) return;
    const wasLookingThrough = lookingThrough;
    if (!wasLookingThrough) {
      setLookingThrough(true);
      await waitFrames(3);
    }
    if (frameLock) await waitForCanvasAspect(canvasEl.current, FRAME_ASPECT);
    const canvas = canvasEl.current;
    const cam = cameraFovRef.current;
    const ts = Date.now();
    // Blocking ground truth for the Screen Test eval (evals/), saved beside the photo.
    if (exportKeypoints && canvas && cam) {
      const mannequins: StageMannequin[] = objects
        .filter((o) => o.kind === "mannequin")
        .map((o) => ({
          color: o.color ?? DEFAULT_MANNEQUIN_COLOR,
          castId: o.castId ?? null,
          joints: Object.fromEntries(
            JOINTS.flatMap((j) => {
              const node = jointNodes.current.get(`${o.id}:${j}`);
              return node ? [[j, node]] : [];
            })
          ),
        }));
      const keypoints = projectStageKeypoints(cam, mannequins, [canvas.width, canvas.height]);
      downloadBlob(new Blob([JSON.stringify(keypoints, null, 2)], { type: "application/json" }), `stage-photo-${ts}.json`);
    }
    canvas?.toBlob((blob) => {
      if (blob) downloadBlob(blob, `stage-photo-${ts}.png`);
      if (!wasLookingThrough) setLookingThrough(false);
    }, "image/png");
  }

  // A take stops itself when timeline playback reaches the end.
  useEffect(() => {
    if (recorder.phase === "recording" && recorder.mode === "take" && !isPlaying) {
      mediaRecorder.current?.stop();
    }
  }, [recorder, isPlaying]);

  function stopRecording() {
    mediaRecorder.current?.stop();
  }

  async function startRecording(mode: RecorderMode) {
    if (recorderRef.current.phase !== "idle") return;
    // Same early-click guard as capturePhoto.
    if (!cameraObj || !canvasEl.current) return;
    const wasLookingThrough = lookingThrough;
    dispatchRecorder({ type: "arm", mode, autoEntered: !wasLookingThrough });
    const token = ++armToken.current;
    const cancelled = () => armToken.current !== token;
    if (mode === "take") {
      setIsPlaying(false);
      setPlayheadTime(0);
    }
    if (!wasLookingThrough) {
      setLookingThrough(true);
      await waitFrames(3);
      if (cancelled()) return;
    }
    const canvas = canvasEl.current;
    if (!canvas) {
      dispatchRecorder({ type: "finish" });
      return;
    }
    if (frameLock) {
      await waitForCanvasAspect(canvas, FRAME_ASPECT);
      if (cancelled()) return;
    }
    // Seedance takes MP4/MOV only; WebM is the fallback for browsers whose
    // MediaRecorder can't write MP4 (we don't bundle a transcoder).
    const { mimeType, ext, seedanceReady } = pickRecorderMimeType((t) => MediaRecorder.isTypeSupported(t));
    const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType });
    // The layout being filmed, logged with the take when it's sent (ENG-001).
    const recordedLayout = objects;
    const autoEntered = !wasLookingThrough;
    recordedChunks.current = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) recordedChunks.current.push(e.data);
    };
    recorder.onstop = () => {
      // Every stop path (button, take end, leaving view) lands here.
      const ts = Date.now();
      saveStageSnapshot(localStorage, ts, recordedLayout);
      downloadBlob(new Blob(recordedChunks.current, { type: mimeType }), `stage-clip-${ts}.${ext}`);
      setRecorderNotice(seedanceReady ? null : "Saved as WebM: convert to MP4 before sending to Seedance.");
      dispatchRecorder({ type: "finish" });
      if (autoEntered) setLookingThrough(false);
    };
    recorder.start();
    mediaRecorder.current = recorder;
    dispatchRecorder({ type: "start" });
    if (mode === "take") setIsPlaying(true);
  }

  const nodes = useRef(new Map<number, THREE.Object3D>());
  const setObjRef = (id: number, obj: THREE.Object3D | null) => {
    if (obj) nodes.current.set(id, obj);
    else nodes.current.delete(id);
  };

  // Keyed `${mannequinId}:${joint}` — a mannequin's own root node lives in
  // `nodes` above via the same objRef path every other object uses; this map
  // contains the articulated joint nodes nested inside it.
  const jointNodes = useRef(new Map<string, THREE.Object3D>());
  const setJointRef = (mannequinId: number, joint: JointKey, obj: THREE.Object3D | null) => {
    const key = `${mannequinId}:${joint}`;
    if (obj) jointNodes.current.set(key, obj);
    else jointNodes.current.delete(key);
  };

  // Ctrl is tracked on window rather than read from the gizmo's mouse event,
  // since TransformControls' onMouseDown doesn't forward the source PointerEvent.
  const ctrlHeld = useRef(false);
  const nextId = useRef(Math.max(1000, ...objects.map((o) => o.id + 1)));
  useEffect(() => {
    const handleKeydown = (e: KeyboardEvent) => {
      ctrlHeld.current = e.ctrlKey;
      // Ctrl+Z, Cmd+P and the like are the browser's, not camera moves.
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      if (e.key === "r" || e.key === "R") {
        setGizmoMode((m) => (m === "translate" ? "rotate" : "translate"));
      }
      const kind = MOVE_KEYS[e.key.toLowerCase()];
      if (kind) startHold(kind);
    };
    const handleKeyup = (e: KeyboardEvent) => {
      ctrlHeld.current = e.ctrlKey;
      const kind = MOVE_KEYS[e.key.toLowerCase()];
      if (kind) stopHold(kind);
    };
    // A held key/mouse-button whose release event never fires (alt-tabbing
    // away mid-hold) would otherwise leave the move stuck running forever.
    const handleBlur = () => {
      ctrlHeld.current = false;
      if (holdRef.current) {
        holdRef.current = null;
        setActiveHoldKind(null);
        syncCameraFromLive();
      }
    };
    window.addEventListener("keydown", handleKeydown);
    window.addEventListener("keyup", handleKeyup);
    window.addEventListener("blur", handleBlur);
    return () => {
      window.removeEventListener("keydown", handleKeydown);
      window.removeEventListener("keyup", handleKeyup);
      window.removeEventListener("blur", handleBlur);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Delete/Backspace removes the selection (never the camera; see removeObject).
  useEffect(() => {
    if (selectedId === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      e.preventDefault();
      deleteSelected();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  // Toolbar menus are native <details>: close them on an outside click or
  // Escape, which also keeps only one open (opening another is an outside click).
  useEffect(() => {
    const closeAll = (except?: Element | null) =>
      document.querySelectorAll<HTMLDetailsElement>("details[data-menu][open]").forEach((d) => {
        if (d !== except) d.open = false;
      });
    const onPointerDown = (e: PointerEvent) => closeAll((e.target as Element).closest("details[data-menu]"));
    const onKeyDown = (e: KeyboardEvent) => e.key === "Escape" && closeAll();
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  // Auto-save on every change (drag, rotate, pose, keyframe, add, duplicate).
  useEffect(() => {
    try {
      localStorage.setItem(stageLayoutKey(projectId), JSON.stringify(objects));
    } catch {
      // storage full or unavailable (private browsing) — layout just won't persist
    }
  }, [objects, projectId]);

  // Recording only makes sense while looking through the camera — stop it
  // (and trigger the download) if the user exits that view mid-recording.
  // Leaving the view while still arming aborts the arming instead.
  useEffect(() => {
    if (lookingThrough) return;
    if (recorderRef.current.phase === "arming") {
      armToken.current++;
      dispatchRecorder({ type: "finish" });
    } else if (mediaRecorder.current?.state === "recording") {
      mediaRecorder.current.stop();
    }
  }, [lookingThrough]);

  function closeMenu(el: Element) {
    const menu = el.closest("details");
    if (menu) menu.open = false;
  }

  /** Picking a menu action closes the menu; on/off toggles (aria-pressed) leave it open. */
  function closeMenuOnPick(e: React.MouseEvent<HTMLElement>) {
    if ((e.target as Element).closest("button:not([aria-pressed])")) closeMenu(e.currentTarget);
  }

  /** Whole scene as JSON (the same objects array the layout persists), so a
   * shot can be authored by hand or by an LLM/agent and loaded back in. */
  function exportScene() {
    const blob = new Blob([JSON.stringify({ schema: SCENE_SCHEMA, objects }, null, 2)], { type: "application/json" });
    downloadBlob(blob, `stage-scene-${Date.now()}.json`);
  }

  async function importScene(file: File) {
    try {
      const loaded = parseScene(JSON.parse(await file.text()));
      nextId.current = Math.max(nextId.current, ...loaded.map((o) => o.id + 1));
      editObjects(() => loaded);
      setSelectedId(null);
      setGizmoMode("translate");
      setPlayheadTime(0);
      setIsPlaying(false);
    } catch (err) {
      alert(`Couldn't load scene: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  function resetLayout() {
    try {
      localStorage.removeItem(stageLayoutKey(projectId));
    } catch {}
    editObjects(() => INITIAL_OBJECTS);
    setSelectedId(null);
    setGizmoMode("translate");
    setActiveJoint(null);
    setPlayheadTime(0);
    setIsPlaying(false);
  }

  // Keep every cast member's stageColor in step with the mannequin they stand
  // on, whatever changed it (assign, reassign, reset, import, delete).
  const castSignature = objects
    .filter((o) => o.kind === "mannequin")
    .map((o) => `${o.castId ?? ""}:${o.color ?? ""}`)
    .join("|");
  useEffect(() => {
    let cancelled = false;
    loadCast(projectId)
      .then((cast) => {
        if (cancelled) return;
        for (const p of castColourPatches(cast, objects)) updateMember(p.id, { stageColor: p.stageColor }, projectId).catch(() => {});
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [castSignature]);

  const cameraObj = objects.find((o) => o.kind === "camera") ?? null;
  // Not tied to selection — capture/record and the move presets need to
  // engage the camera's view regardless of what's currently selected.
  const lookingThroughId = lookingThrough ? (cameraObj?.id ?? null) : null;

  // Mirrored into a ref so the
  // mount-once keydown/keyup listeners always see the current camera id
  // without needing to be torn down and rebuilt on every objects change.
  const cameraIdRef = useRef<number | null>(cameraObj?.id ?? null);
  useEffect(() => {
    cameraIdRef.current = cameraObj?.id ?? null;
  }, [cameraObj?.id]);

  const selected = objects.find((o) => o.id === selectedId) ?? null;
  // Undo/redo can take the selected object away; drop the selection with it
  // so the gizmo doesn't stay attached to a node that has left the scene.
  if (selectedId !== null && !selected) setSelectedId(null);
  const canDuplicate = selected?.kind === "box" || selected?.kind === "ball" || selected?.kind === "purse";
  const canKeyframeSelection =
    selected?.kind === "box" ||
    selected?.kind === "ball" ||
    selected?.kind === "purse" ||
    selected?.kind === "mannequin" ||
    selected?.kind === "camera";

  // Refs attach during the commit that follows a selectedId change, so the
  // live Object3D isn't readable until an effect runs after that commit —
  // reading nodes.current straight in the render body would risk a stale
  // (pre-attach) value on the render where selection just changed.
  const [selectedNode, setSelectedNode] = useState<THREE.Object3D | null>(null);
  useEffect(() => {
    setSelectedNode(selectedId !== null ? (nodes.current.get(selectedId) ?? null) : null);
  }, [selectedId]);

  // Pose mode only applies to a selected mannequin — derived rather than
  // synced back into `gizmoMode` via an effect, so selecting something else
  // falls back to Move/Rotate for this render without a cascading update.
  const selectedKind = selected?.kind ?? null;
  const effectiveGizmoMode = gizmoMode === "pose" && selectedKind !== "mannequin" ? "translate" : gizmoMode;
  const effectiveActiveJoint = effectiveGizmoMode === "pose" ? activeJoint : null;

  const [activeJointNode, setActiveJointNode] = useState<THREE.Object3D | null>(null);
  useEffect(() => {
    setActiveJointNode(
      selectedId !== null && effectiveActiveJoint
        ? (jointNodes.current.get(`${selectedId}:${effectiveActiveJoint}`) ?? null)
        : null
    );
  }, [selectedId, effectiveActiveJoint]);

  function addFromInventory(kind: "box" | "ball" | "purse" | "mannequin" | "wind") {
    const id = nextId.current++;
    const base: SceneObject = {
      id,
      kind,
      position: [0, 0, 2],
      rotation: [0, 0, 0],
      color: pickFreeColour(objects, id),
    };
    if (kind === "box") {
      base.position = [0, newSize / 2, 2];
      base.size = newSize;
      base.length = newLength;
      base.breadth = newBreadth;
    } else if (kind === "ball") {
      base.position = [0, newSize, 2];
      base.size = newSize;
    } else if (kind === "purse") {
      // fixed handbag scale; the Size/L/B inputs are box-scale. Lifted onto
      // the floor's top face (y=0.1) so the opening isn't partly buried.
      base.position = [0, 0.1, 2];
      base.size = PURSE_SIZE.height;
      base.length = PURSE_SIZE.length;
      base.breadth = PURSE_SIZE.breadth;
    }
    else if (kind === "wind") {
      delete base.color;
      base.strength = 0.5;
      base.gust = false;
      base.at = 0;
    }
    // mannequin stands at y=0 — its own geometry is already floor-relative,
    // and its rest pose defaults inside the Mannequin component
    editObjects((prev) => [...prev, base]);
    setInventoryOpen(false);
    setSelectedId(id);
    setGizmoMode("translate");
  }

  function deleteSelected() {
    if (selectedId === null) return;
    const id = selectedId;
    editObjects((prev) => removeObject(prev, id));
    if (objects.find((o) => o.id === id)?.kind !== "camera") setSelectedId(null);
  }

  function updateWind(patch: Partial<SceneObject>) {
    editObjects((prev) => prev.map((o) => (o.id === selectedId ? { ...o, ...patch } : o)));
  }

  // Ctrl+drag leaves a copy at the start position — the gizmo keeps
  // manipulating the object it already grabbed, so the "moved" one and the
  // "left behind" one are just whichever mesh instance ends up where.
  function handleGizmoMouseDown() {
    if (!ctrlHeld.current || !selected || !canDuplicate) return;
    const clone: SceneObject = { ...selected, id: nextId.current++ };
    editObjects((prev) => [...prev, clone]);
  }

  // Fires continuously while dragging. Reads the gizmo-mutated transform
  // back into React state — without this, the next render's position/
  // rotation props would snap the object back to its pre-drag value.
  //
  // A keyframed object skips the write instead: its rendered position comes
  // from interpolating keyframes (see SceneContents), not from these base
  // fields, so writing here would do nothing useful — and since we don't
  // touch `objects`, nothing re-renders mid-drag to fight the gizmo's own
  // direct mutation of the node. The drag is only made permanent by an
  // explicit "+ Key" click, which reads the (now-dragged) live node.
  function syncSelectedTransform() {
    if (selectedId === null || !selectedNode || selected?.keyframes?.length) return;
    const { x, y, z } = selectedNode.position;
    const rotation: Vec3 = [selectedNode.rotation.x, selectedNode.rotation.y, selectedNode.rotation.z];
    editObjects((prev) => prev.map((o) => (o.id === selectedId ? { ...o, position: [x, y, z], rotation } : o)));
  }

  /** The pose a mannequin shows at the playhead: its pose track if it has
   * one, else its static pose. Fully resolved so edits can spread it. */
  function poseAtPlayhead(o: SceneObject): MannequinPose {
    return interpolatePose(o.keyframes, playheadTime) ?? resolvePose(o.pose);
  }

  /** Writes a pose edit for the selected mannequin. Once a figure has any
   * pose keyframe the static pose is never shown, so editing it would look
   * like nothing happened — instead the edit auto-keys at the playhead,
   * keeping the interpolated position/rotation so the move isn't disturbed.
   * Figures without pose keys keep the plain static write. */
  function writeSelectedPose(edit: (current: MannequinPose) => MannequinPose) {
    if (selectedId === null) return;
    editObjects((prev) =>
      prev.map((o) => {
        if (o.id !== selectedId) return o;
        const pose = edit(poseAtPlayhead(o));
        if (!o.keyframes?.some((k) => k.pose)) return { ...o, pose };
        const at = interpolateTransform(o.keyframes, playheadTime)!;
        return { ...o, keyframes: upsertKeyframe(o.keyframes, playheadTime, at.position, at.rotation, pose) };
      })
    );
  }

  /** Same idea as syncSelectedTransform, but for one limb's pivot rotation.
   * Unlike a body drag this writes straight through on every change: it goes
   * to the static pose, or auto-keys at the playhead once the figure has a
   * pose track (see writeSelectedPose). */
  function syncJointTransform() {
    if (selectedId === null || !effectiveActiveJoint || !activeJointNode) return;
    const rotation: Vec3 = [activeJointNode.rotation.x, activeJointNode.rotation.y, activeJointNode.rotation.z];
    writeSelectedPose((current) => ({ ...current, [effectiveActiveJoint]: rotation }));
  }

  // Persists the camera's live (imperatively-mutated) transform/FOV back
  // into React state once a hold move fully stops — same idea as
  // syncSelectedTransform, just for whichever move just finished.
  function syncCameraFromLive() {
    const cameraId = cameraIdRef.current;
    if (cameraId === null) return;
    const camNode = nodes.current.get(cameraId);
    const cam = cameraFovRef.current;
    if (!camNode || !cam) return;
    const position: Vec3 = [camNode.position.x, camNode.position.y, camNode.position.z];
    const rotation: Vec3 = [camNode.rotation.x, camNode.rotation.y, camNode.rotation.z];
    editObjects((prev) => prev.map((o) => (o.id === cameraId ? applyCameraMove(o, position, rotation, cam.fov, playheadRef.current) : o)));
  }

  // Grabbed on keydown/mousedown. Ignores a repeat trigger for the move
  // already in progress (keyboard auto-repeat would otherwise re-arm a
  // dolly-zoom move's fixed `k` constant every ~30ms).
  function startHold(kind: MoveKind) {
    const cameraId = cameraIdRef.current;
    if (cameraId === null) return;
    const camNode = nodes.current.get(cameraId);
    const cam = cameraFovRef.current;
    if (!camNode || !cam) return;
    if (holdRef.current?.kind === kind) return;

    // A hold and a whip both drive the same camera node directly — starting
    // one while the other is mid-flight would fight over its position/FOV.
    if (whipRef.current) {
      whipRef.current = null;
      setActiveWhipKind(null);
    }

    const state: HoldState = { kind };
    if (kind === "dolly-zoom-in" || kind === "dolly-zoom-out") {
      const focus = new THREE.Vector3(0, 1, 0);
      const d0 = camNode.position.distanceTo(focus);
      state.k = d0 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
    }
    holdRef.current = state;
    setActiveHoldKind(kind);
  }

  // Released on keyup/mouseup/mouseleave — stops immediately, no ease-out.
  function stopHold(kind: MoveKind) {
    if (holdRef.current?.kind !== kind) return;
    holdRef.current = null;
    syncCameraFromLive();
    setActiveHoldKind(null);
  }

  // Fired on click, not held. Unlike a hold, a whip doesn't need a matching
  // "stop" call — WhipMoveAnimator runs it to completion on its own timer
  // and syncs the result back via onSettled.
  function startWhip(kind: WhipKind) {
    const cameraId = cameraIdRef.current;
    if (cameraId === null) return;
    const camNode = nodes.current.get(cameraId);
    const cam = cameraFovRef.current;
    if (!camNode || !cam) return;
    if (whipRef.current) return; // let the current whip finish before starting another

    if (holdRef.current) {
      holdRef.current = null;
      setActiveHoldKind(null);
    }

    if (kind === "whip-pan-left" || kind === "whip-pan-right") {
      const sign = kind === "whip-pan-right" ? 1 : -1;
      whipRef.current = {
        kind,
        start: performance.now(),
        from: camNode.rotation.y,
        to: camNode.rotation.y + sign * THREE.MathUtils.degToRad(WHIP_PAN_ANGLE_DEG),
      };
    } else {
      const focus = new THREE.Vector3(0, 1, 0);
      const dir = camNode.position.clone().sub(focus).normalize();
      const d0 = camNode.position.distanceTo(focus);
      const factor = kind === "whip-dolly-zoom-in" ? 1 / WHIP_DOLLY_FACTOR : WHIP_DOLLY_FACTOR;
      const to = THREE.MathUtils.clamp(d0 * factor, MIN_DOLLY_DIST, MAX_DOLLY_DIST);
      whipRef.current = {
        kind,
        start: performance.now(),
        from: d0,
        to,
        k: d0 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2),
        focus,
        dir,
      };
    }
    setActiveWhipKind(kind);
  }

  function togglePlay() {
    if (!isPlaying && playheadTime >= TIMELINE_DURATION) setPlayheadTime(0);
    setIsPlaying((p) => !p);
  }

  /** Captures the selected object's current live transform (its dragged
   * position if mid-edit, its interpolated one otherwise) as a keyframe at
   * the current playhead time — the only way a keyframed object's pose
   * actually changes, and how a static object gets its first keyframe. */
  function addKeyframe() {
    // selectedNode lags a just-added object: the selection effect can run
    // before the Canvas reconciler attaches its ref, so read the live map.
    const node = selected && (selectedNode ?? nodes.current.get(selected.id));
    if (!selected || !node || !canKeyframeSelection) return;
    const { x, y, z } = node.position;
    const rotation: Vec3 = [node.rotation.x, node.rotation.y, node.rotation.z];
    editObjects((prev) =>
      prev.map((o) => {
        if (o.id !== selected.id) return o;
        // A mannequin's key also captures the pose it shows right now, so
        // its first key starts the pose track from the static pose.
        const pose = o.kind === "mannequin" ? poseAtPlayhead(o) : undefined;
        return { ...o, keyframes: upsertKeyframe(o.keyframes, playheadTime, [x, y, z], rotation, pose) };
      })
    );
  }

  function deleteKeyframe() {
    if (!selected) return;
    const { keyframes, removed } = deleteKeyframeNear(selected.keyframes, playheadTime);
    if (!removed) return;
    editObjects((prev) =>
      prev.map((o) => {
        if (o.id !== selected.id) return o;
        // Likewise for the pose track: when its last key goes, keep that
        // pose as the static one instead of reverting to an old static pose.
        const pose = removed.pose && !keyframes.some((k) => k.pose) ? resolvePose(removed.pose) : o.pose;
        if (keyframes.length === 0) {
          // last keyframe gone — freeze at its pose so the object doesn't
          // jump back to whatever the base position/rotation used to be
          return { ...o, keyframes: undefined, position: removed.position, rotation: removed.rotation, pose };
        }
        return { ...o, keyframes, pose };
      })
    );
  }

  const frame = frameLock && lookingThrough && stageSize ? fitAspect(stageSize.width, stageSize.height, FRAME_ASPECT) : null;

  const keyframeTimes = selected?.keyframes?.map((k) => k.time) ?? [];
  const hasKeyframeAtPlayhead = !!selected?.keyframes?.some((k) => Math.abs(k.time - playheadTime) < KEYFRAME_EPSILON);
  const selectedPose = selected?.kind === "mannequin" ? poseAtPlayhead(selected) : undefined;
  const selectedDisplay =
    selected && (selected.keyframes?.length ? interpolateTransform(selected.keyframes, playheadTime) : { position: selected.position, rotation: selected.rotation });

  return (
    <div ref={stageEl} className="relative h-full w-full">
      {frame && <div aria-hidden="true" className="absolute inset-0 bg-black" />}
      <div
        data-testid="stage-frame"
        className="absolute"
        style={frame ? { left: frame.x, top: frame.y, width: frame.width, height: frame.height } : { inset: 0 }}
      >
      <Canvas
        shadows
        dpr={[1, 2]}
        className="!absolute inset-0"
        onPointerMissed={() => setSelectedId(null)}
        // Photo/video capture reads pixels back from this buffer on demand
        // (a button click, not synced to the render loop) — without this,
        // the WebGL buffer can already be cleared by the time toBlob/
        // captureStream runs, producing a blank capture.
        gl={{ preserveDrawingBuffer: true }}
        onCreated={(state) => {
          canvasEl.current = state.gl.domElement;
        }}
      >
        <color attach="background" args={[BACKDROP_COLOR]} />
        <PerspectiveCamera ref={setOrbitCamera} makeDefault={!lookingThrough} position={[3.5, 2.2, 5]} fov={45} />
        {/* Pinned to the orbit camera: left to follow the default camera, the
            controls get rebuilt on the look-through swap and OrbitControls'
            constructor re-aims the shot camera at the world origin. */}
        <OrbitControls
          camera={orbitCamera ?? undefined}
          makeDefault
          enabled={!lookingThrough}
          target={[0, 1, 0]}
          minDistance={3}
          maxDistance={12}
          maxPolarAngle={1.5}
          enableDamping
        />

        <SceneContents
          objects={objects}
          selectedId={selectedId}
          onSelect={setSelectedId}
          objRef={setObjRef}
          lookingThroughId={lookingThroughId}
          cameraRef={cameraFovRef}
          playheadTime={playheadTime}
          poseModeId={effectiveGizmoMode === "pose" ? selectedId : null}
          activeJoint={effectiveActiveJoint}
          onSelectJoint={setActiveJoint}
          jointRef={setJointRef}
          backdrop={backdrop}
        />

        {selectedNode && effectiveGizmoMode !== "pose" && !isPlaying && (
          <TransformControls
            object={selectedNode}
            mode={effectiveGizmoMode}
            space={effectiveGizmoMode === "translate" ? "world" : "local"}
            onMouseDown={handleGizmoMouseDown}
            onObjectChange={syncSelectedTransform}
          />
        )}

        {activeJointNode && effectiveGizmoMode === "pose" && !isPlaying && (
          <TransformControls object={activeJointNode} mode="rotate" space="local" onObjectChange={syncJointTransform} />
        )}

        {cameraObj && (
          <>
            <HoldMoveAnimator nodesRef={nodes} cameraIdRef={cameraIdRef} camRef={cameraFovRef} holdRef={holdRef} />
            <WhipMoveAnimator
              nodesRef={nodes}
              cameraIdRef={cameraIdRef}
              camRef={cameraFovRef}
              whipRef={whipRef}
              onSettled={() => {
                syncCameraFromLive();
                setActiveWhipKind(null);
              }}
            />
            <FlyController
              active={lookingThrough}
              dragLookEnabled={dragLookEnabled}
              nodesRef={nodes}
              cameraIdRef={cameraIdRef}
              whipRef={whipRef}
              onSettled={syncCameraFromLive}
            />
          </>
        )}

        <PlaybackDriver
          isPlaying={isPlaying}
          duration={TIMELINE_DURATION}
          onFrame={(delta) => {
            // Stops (doesn't loop) once the playhead reaches the end. This
            // is a useFrame callback, not a React effect, so setting two
            // pieces of state from it directly — rather than deriving the
            // stop from an effect watching playheadTime — is the intended
            // "notify React from an external system" pattern, not the
            // derived-state-in-an-effect anti-pattern.
            const next = Math.min(playheadTime + delta, TIMELINE_DURATION);
            setPlayheadTime(next);
            if (next >= TIMELINE_DURATION) setIsPlaying(false);
          }}
        />

        <ContactShadows position={[0, 0.11, 0]} opacity={0.4} scale={10} blur={2} far={4} />
      </Canvas>
      </div>

      {recorderNotice && (
        <div role="status" className="absolute bottom-20 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-full border border-warn bg-bg-panel py-1.5 pl-4 pr-2 text-[11px] text-warn">
          {recorderNotice}
          <button type="button" onClick={() => setRecorderNotice(null)} className="rounded-full px-2 text-fg-dim hover:text-fg" aria-label="Dismiss">
            ×
          </button>
        </div>
      )}

      {lookingThrough && (
        <div aria-label="Camera view controls" className="absolute left-1/2 top-6 flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-3 rounded-full border border-border bg-bg-panel py-1.5 pl-4 pr-2 text-[11px] text-fg-dim shadow-sm">
            <span className="hidden whitespace-nowrap sm:inline">W A S D move</span>
            <span className="hidden whitespace-nowrap sm:inline">{dragLookEnabled ? "Left-drag to look" : "F + left-drag to look"}</span>
            <button
              type="button"
              aria-pressed={dragLookEnabled}
              aria-label={`Drag to look ${dragLookEnabled ? "on" : "off"}`}
              onClick={() => setDragLookEnabled((v) => !v)}
              className={`shrink-0 rounded-full border px-3 py-1.5 transition-colors ${
                dragLookEnabled ? "border-accent bg-accent text-bg font-medium" : "border-border hover:border-accent hover:text-fg"
              }`}
            >
              Drag to look {dragLookEnabled ? "on" : "off"}
            </button>
            <details className="group shrink-0">
              <summary className="cursor-pointer list-none rounded-full px-3 py-1.5 text-fg transition-colors hover:bg-border [&::-webkit-details-marker]:hidden">
                Shortcuts <span aria-hidden="true" className="ml-1 inline-block transition-transform group-open:rotate-180">⌄</span>
              </summary>
              <div className="absolute right-0 top-full mt-2 max-h-[60vh] w-[360px] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-2xl border border-border bg-bg-panel p-4 text-xs leading-5 shadow-lg">
                <p className="mb-3 text-fg">Hold a key to move. Release it to stop.</p>
                {([
                  ["Movement", [["W / S", "Forward / back"], ["A / D", "Strafe left / right"], ["Q / E", "Down / up"], ["Shift", "Speed boost"]]],
                  ["Rotation", [["L / P", "Pan / yaw — left / right"], ["T / B", "Tilt / pitch — up / down"], [", / .", "Roll — left / right"]]],
                  ["Lens", [["Z / X", "Zoom in / out"], ["I / O", "Dolly zoom in / out"]]],
                ] as const).map(([heading, rows]) => (
                  <section key={heading} className="mb-3">
                    <h3 className="mb-1 text-[10px] font-medium uppercase tracking-[0.12em] text-fg-faint">{heading}</h3>
                    <dl className="grid grid-cols-[5rem_1fr] items-baseline gap-x-3 gap-y-1">
                      {rows.map(([keys, action]) => (
                        <div key={keys} className="contents">
                          <dt className="font-mono font-medium text-fg">{keys}</dt>
                          <dd>{action}</dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                ))}
                <div className="border-t border-border pt-3">
                  <p className="font-medium text-fg">Look around</p>
                  <p>Hold <kbd className="font-mono text-fg">F</kbd> and left-drag, or right-drag.</p>
                  <p className="mt-1">Turn on <span className="text-fg">Drag to look</span> for left-drag without holding a key. Turn it off to select objects again.</p>
                </div>
              </div>
            </details>
        </div>
      )}

      {/* Bottom dock: the toolbar sits on the floor and lifts only when the Timeline renders under it */}
      <div className="pointer-events-none absolute inset-x-6 bottom-4 flex flex-col items-start gap-3 [&>*]:pointer-events-auto">
        {/* Toolbar row; the readout wraps to its own line rather than overlap when space runs out */}
        <div className="!pointer-events-none flex w-full flex-wrap items-end gap-x-6 gap-y-2 [&>*]:pointer-events-auto">
          {/* Rule of 3: Build (gizmo, add, cast) · Camera · Set */}
          <div className="flex items-end gap-6">
            <div className="flex items-end gap-1" aria-label="Build">
              <div className="flex rounded-full border border-border bg-bg-panel p-1">
                {(["translate", "rotate"] as const).map((mode) => (
                  <button
                    key={mode}
                    onClick={() => setGizmoMode(mode)}
                    title="Toggle with R"
                    className={`rounded-full px-3 py-1.5 text-[10px] uppercase tracking-[0.2em] transition-colors ${
                      effectiveGizmoMode === mode ? "bg-accent text-bg font-medium" : "text-fg-dim hover:text-fg"
                    }`}
                  >
                    {mode === "translate" ? "Move" : "Rotate"}
                  </button>
                ))}
                {selected?.kind === "mannequin" && (
                  <button
                    onClick={() => { setIsPlaying(false); setGizmoMode("pose"); }}
                    title="Select body parts, adjust joints, or apply a preset pose"
                    className={`rounded-full px-3 py-1.5 text-[10px] uppercase tracking-[0.2em] transition-colors ${
                      effectiveGizmoMode === "pose" ? "bg-accent text-bg font-medium" : "text-fg-dim hover:text-fg"
                    }`}
                  >
                    Pose
                  </button>
                )}
              </div>
              <div className="relative">
                {inventoryOpen && (
                  <div className="absolute bottom-full left-0 mb-2 flex flex-col gap-2 rounded-2xl border border-border bg-bg-panel p-3">
                    <div className="flex items-center gap-2">
                      {([
                        ["Size", newSize, setNewSize],
                        ["L", newLength, setNewLength],
                        ["B", newBreadth, setNewBreadth],
                      ] as const).map(([label, value, setValue]) => (
                        <span key={label} className="flex items-center gap-1 rounded-full border border-border py-1 pl-3 pr-1">
                          <span className="text-[10px] uppercase tracking-[0.2em] text-fg-dim">{label}</span>
                          <input
                            type="number"
                            min={0.2}
                            max={2}
                            step={0.1}
                            value={value}
                            onChange={(e) => setValue(Number(e.target.value) || DEFAULT_SIZE.box)}
                            className="w-11 rounded-full bg-transparent px-1 py-1 text-[10px] text-fg outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                          />
                        </span>
                      ))}
                    </div>
                    <Inventory onAdd={addFromInventory} />
                  </div>
                )}
                <button
                  onClick={() => setInventoryOpen((v) => !v)}
                  className={`rounded-full border px-4 py-2 text-[10px] uppercase tracking-[0.2em] transition-colors ${
                    inventoryOpen
                      ? "border-accent bg-accent text-bg"
                      : "border-border bg-bg-panel text-fg-dim hover:border-accent hover:text-fg"
                  }`}
                >
                  {inventoryOpen ? "× Add" : "+ Add"}
                </button>
              </div>
              <CastPanel
                projectId={projectId}
                open={castOpen}
                onToggle={() => setCastOpen((v) => !v)}
                canAssign={selected?.kind === "mannequin"}
                assignedId={selected?.kind === "mannequin" ? (selected.castId ?? null) : null}
                onAssign={(castId) => {
                  if (!selected || selected.kind !== "mannequin") return;
                  editObjects((prev) => prev.map((o) => (o.id === selected.id ? { ...o, castId: castId ?? undefined } : o)));
                }}
              />
            </div>

            {cameraObj && (
              <div className="flex items-end gap-1" aria-label="Camera">
                <div className="flex items-center gap-1 rounded-full border border-border bg-bg-panel p-1">
                  <button
                    onClick={() => setLookingThrough((v) => !v)}
                    className={`rounded-full px-3 py-1.5 text-[10px] uppercase tracking-[0.2em] transition-colors ${
                      lookingThrough ? "bg-accent text-bg font-medium" : "text-fg-dim hover:text-fg"
                    }`}
                  >
                    {lookingThrough ? "Exit view" : "View"}
                  </button>
                  <button
                    onClick={() => setFrameLock((v) => !v)}
                    aria-pressed={frameLock}
                    title="Lock camera view, photos and recordings to a vertical 9:16 frame"
                    className={`rounded-full px-3 py-1.5 text-[10px] uppercase tracking-[0.2em] transition-colors ${
                      frameLock ? "bg-accent text-bg font-medium" : "text-fg-dim hover:text-fg"
                    }`}
                  >
                    9:16
                  </button>
                  <details data-menu className="relative">
                    <summary className="cursor-pointer list-none rounded-full px-3 py-1.5 text-[10px] uppercase tracking-[0.2em] transition-colors text-fg-dim hover:text-fg [&::-webkit-details-marker]:hidden">Capture ▾</summary>
                    <div className="absolute bottom-full left-0 mb-2 flex flex-col items-start gap-1 rounded-2xl border border-border bg-bg-panel p-2" onClick={closeMenuOnPick}>
                      <button
                        onClick={capturePhoto}
                        className="rounded-full px-3 py-1.5 text-[10px] uppercase tracking-[0.2em] transition-colors text-fg-dim hover:text-fg"
                      >
                        Photo
                      </button>
                      <button
                        onClick={() => writeExportKeypoints(!exportKeypoints)}
                        aria-pressed={exportKeypoints}
                        title="Also download the mannequins' joint keypoints (stage-photo-<ts>.json) with each photo, as ground truth for the Screen Test eval"
                        className={`whitespace-nowrap rounded-full px-3 py-1.5 text-[10px] uppercase tracking-[0.2em] transition-colors ${
                          exportKeypoints ? "bg-accent text-bg font-medium" : "text-fg-dim hover:text-fg"
                        }`}
                      >
                        + Keypoints
                      </button>
                    </div>
                  </details>
                  {recorder.phase === "recording" ? (
                    // Stop stays one click away, never tucked in a menu.
                    <button onClick={stopRecording} className="rounded-full px-3 py-1.5 text-[10px] uppercase tracking-[0.2em] transition-colors bg-accent text-bg font-medium">
                      ● Stop recording
                    </button>
                  ) : (
                    <details data-menu className="relative">
                      <summary className="cursor-pointer list-none rounded-full px-3 py-1.5 text-[10px] uppercase tracking-[0.2em] transition-colors text-fg-dim hover:text-fg [&::-webkit-details-marker]:hidden">Record ▾</summary>
                      <div className="absolute bottom-full left-0 mb-2 flex flex-col items-start gap-1 rounded-2xl border border-border bg-bg-panel p-2" onClick={closeMenuOnPick}>
                        <button
                          onClick={() => startRecording("clip")}
                          disabled={recorder.phase === "arming"}
                          className="rounded-full px-3 py-1.5 text-[10px] uppercase tracking-[0.2em] transition-colors text-fg-dim hover:text-fg disabled:opacity-40"
                        >
                          Clip
                        </button>
                        <button
                          onClick={() => startRecording("take")}
                          disabled={recorder.phase === "arming"}
                          title="Plays the timeline from 0 while recording and stops at the end"
                          className="rounded-full px-3 py-1.5 text-[10px] uppercase tracking-[0.2em] transition-colors text-fg-dim hover:text-fg disabled:opacity-40"
                        >
                          Take
                        </button>
                      </div>
                    </details>
                  )}
                </div>
            <div className="relative">
              {cameraMovesOpen && (
                <div className="absolute bottom-full left-0 mb-2 flex flex-col gap-2 rounded-2xl border border-border bg-bg-panel p-3">
                  <div className="flex flex-col gap-1">
                    <span className="pl-2 text-[10px] uppercase tracking-[0.2em] text-fg-dim">Hold</span>
                    {MOVE_ROWS.map(([negKind, posKind, label]) => (
                      <div key={label} className="flex items-center gap-1">
                        <span className="w-20 pl-2 text-[10px] uppercase tracking-[0.2em] text-fg-dim">{label}</span>
                        {[negKind, posKind].map((kind) => (
                          <button
                            key={kind}
                            onMouseDown={() => startHold(kind)}
                            onMouseUp={() => stopHold(kind)}
                            onMouseLeave={() => stopHold(kind)}
                            className={`rounded-full border border-border px-3 py-1.5 text-[10px] uppercase tracking-[0.2em] transition-colors ${
                              activeHoldKind === kind ? "bg-accent text-bg font-medium" : "text-fg-dim hover:border-accent hover:text-fg"
                            }`}
                          >
                            {MOVE_SHORT_LABELS[kind]}
                          </button>
                        ))}
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-col gap-1 border-t border-border pt-2">
                    <span className="pl-2 text-[10px] uppercase tracking-[0.2em] text-fg-dim">Whip</span>
                    {WHIP_ROWS.map(([negKind, posKind, label]) => (
                      <div key={label} className="flex items-center gap-1">
                        <span className="w-20 pl-2 text-[10px] uppercase tracking-[0.2em] text-fg-dim">{label}</span>
                        {[negKind, posKind].map((kind) => (
                          <button
                            key={kind}
                            onClick={() => startWhip(kind)}
                            className={`rounded-full border border-border px-3 py-1.5 text-[10px] uppercase tracking-[0.2em] transition-colors ${
                              activeWhipKind === kind ? "bg-accent text-bg font-medium" : "text-fg-dim hover:border-accent hover:text-fg"
                            }`}
                          >
                            {WHIP_SHORT_LABELS[kind]}
                          </button>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <button
                onClick={() => setCameraMovesOpen((v) => !v)}
                className={`rounded-full border px-4 py-2 text-[10px] uppercase tracking-[0.2em] transition-colors ${
                  cameraMovesOpen
                    ? "border-accent bg-accent text-bg"
                    : "border-border bg-bg-panel text-fg-dim hover:border-accent hover:text-fg"
                }`}
              >
                {cameraMovesOpen ? "× Camera moves" : "+ Camera moves"}
              </button>
            </div>
              </div>
            )}

            <details data-menu className="relative">
              <summary className="block cursor-pointer list-none rounded-full border border-border bg-bg-panel px-4 py-2 text-[10px] uppercase tracking-[0.2em] text-fg-dim transition-colors hover:border-accent hover:text-fg [&::-webkit-details-marker]:hidden">
                Set ⋯
              </summary>
              <div className="absolute bottom-full left-0 mb-2 flex flex-col items-start gap-1 rounded-2xl border border-border bg-bg-panel p-2" onClick={closeMenuOnPick}>
                <span className="pl-3 text-[10px] uppercase tracking-[0.2em] text-fg-faint">Backdrop</span>
                <div className="flex items-center gap-1" aria-label="Backdrop">
                  {(["plain", "green"] as const).map((kind) => (
                    <button
                      key={kind}
                      onClick={() => setBackdrop({ kind })}
                      className={`whitespace-nowrap rounded-full px-3 py-1.5 text-[10px] uppercase tracking-[0.2em] transition-colors ${
                        backdrop.kind === kind ? "bg-accent text-bg font-medium" : "text-fg-dim hover:text-fg"
                      }`}
                    >
                      {kind === "plain" ? "Plain" : "Green screen"}
                    </button>
                  ))}
                  <label
                    className={`cursor-pointer rounded-full px-3 py-1.5 text-[10px] uppercase tracking-[0.2em] transition-colors ${
                      backdrop.kind === "image" ? "bg-accent text-bg font-medium" : "text-fg-dim hover:text-fg"
                    }`}
                  >
                    Image…
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) setBackdrop({ kind: "image", url: URL.createObjectURL(file) });
                        e.target.value = "";
                        closeMenu(e.target);
                      }}
                    />
                  </label>
                </div>
                <div className="w-full border-t border-border" />
                <button
                  onClick={exportScene}
                  className="whitespace-nowrap rounded-full px-3 py-1.5 text-[10px] uppercase tracking-[0.2em] transition-colors text-fg-dim hover:text-fg"
                >
                  Export scene
                </button>
                <label className="cursor-pointer whitespace-nowrap rounded-full px-3 py-1.5 text-[10px] uppercase tracking-[0.2em] transition-colors text-fg-dim hover:text-fg">
                  Import scene
                  <input
                    type="file"
                    accept="application/json,.json"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) importScene(file);
                      e.target.value = "";
                      closeMenu(e.target);
                    }}
                  />
                </label>
                <button
                  onClick={resetLayout}
                  className="whitespace-nowrap rounded-full px-3 py-1.5 text-[10px] uppercase tracking-[0.2em] transition-colors text-fg-dim hover:text-fg"
                >
                  Reset layout
                </button>
              </div>
            </details>
          </div>

          {selected && selectedDisplay && (
            <div className="ml-auto flex flex-col items-end gap-1 text-right">
              {selected.kind !== "camera" && (
                <button
                  onClick={deleteSelected}
                  title="Delete object (Delete / Backspace)"
                  className="rounded-full border border-border bg-bg-panel px-3 py-1 text-[10px] uppercase tracking-[0.2em] text-fg-dim transition-colors hover:border-accent hover:text-fg"
                >
                  Delete object
                </button>
              )}
              {canDuplicate && (
                <p className="text-[10px] uppercase tracking-[0.15em] text-fg-faint">hold ctrl and drag to duplicate</p>
              )}
              {selected.kind === "wind" && (
                <div className="flex items-center gap-2 rounded-full border border-border bg-bg-panel py-1 pl-3 pr-2 text-[10px] uppercase tracking-[0.2em] text-fg-dim">
                  <label className="flex items-center gap-1">
                    Strength
                    <input
                      type="number" min={0} step={0.1}
                      value={selected.strength ?? 0.5}
                      onChange={(e) => updateWind({ strength: Math.max(0, Number(e.target.value) || 0) })}
                      className="w-11 bg-transparent px-1 text-fg outline-none"
                    />
                  </label>
                  <label className="flex items-center gap-1">
                    Gust
                    <input type="checkbox" checked={selected.gust ?? false} onChange={(e) => updateWind({ gust: e.target.checked })} />
                  </label>
                  <label className="flex items-center gap-1">
                    At
                    <input
                      type="number" min={0} max={TIMELINE_DURATION} step={0.1}
                      value={selected.at ?? 0}
                      onChange={(e) => updateWind({ at: Math.min(TIMELINE_DURATION, Math.max(0, Number(e.target.value) || 0)) })}
                      className="w-11 bg-transparent px-1 text-fg outline-none"
                    />
                    s
                  </label>
                </div>
              )}
              {effectiveGizmoMode === "pose" ? (
                effectiveActiveJoint ? (
                  <TransformReadout
                    mode="rotate"
                    position={[0, 0, 0]}
                    rotation={(selectedPose ?? DEFAULT_POSE)[effectiveActiveJoint]}
                    label={JOINT_LABELS[effectiveActiveJoint]}
                  />
                ) : (
                  <p className="text-[10px] uppercase tracking-[0.15em] text-fg-faint">click a joint to pose it</p>
                )
              ) : (
                <TransformReadout mode={effectiveGizmoMode} position={selectedDisplay.position} rotation={selectedDisplay.rotation} />
              )}
            </div>
          )}
        </div>

        {selected && canKeyframeSelection && (
          <Timeline
            duration={TIMELINE_DURATION}
            playheadTime={playheadTime}
            onScrub={(t) => {
              setIsPlaying(false);
              setPlayheadTime(t);
            }}
            isPlaying={isPlaying}
            onTogglePlay={togglePlay}
            keyframeTimes={keyframeTimes}
            canKeyframe={canKeyframeSelection}
            hasKeyframeAtPlayhead={hasKeyframeAtPlayhead}
            onAddKey={addKeyframe}
            onDeleteKey={deleteKeyframe}
          />
        )}
      </div>

      {selected?.kind === "mannequin" && effectiveGizmoMode === "pose" && !isPlaying && (
        <PosePanel key={`${selected.id}:${selected.castId ?? "unassigned"}`} characterId={selected.castId} pose={selectedPose} joint={effectiveActiveJoint ?? "leftArm"} onSelect={setActiveJoint}
          onChange={(pose) => writeSelectedPose(() => pose)} />
      )}
    </div>
  );
}
