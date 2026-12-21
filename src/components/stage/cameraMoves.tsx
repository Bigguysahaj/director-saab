"use client";

import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { FLY_BOOST, FLY_SPEED, MAX_FLY_DELTA, flyStep, hasFlyInput, lookStep, type FlyInput } from "./flyMath";

export type MoveKind = "dolly-zoom-in" | "dolly-zoom-out" | "zoom-in" | "zoom-out" | "pan-left" | "pan-right" | "pan-top" | "pan-bottom" | "roll-left" | "roll-right";

// Key bound to each move — held down (not clicked) to run it.
export const MOVE_KEYS: Record<string, MoveKind> = {
  i: "dolly-zoom-in",
  o: "dolly-zoom-out",
  z: "zoom-in",
  x: "zoom-out",
  p: "pan-right",
  l: "pan-left",
  t: "pan-top",
  b: "pan-bottom",
  ".": "roll-right",
  ",": "roll-left",
};
// Short label shown on each button — paired with the row's own move-name label.
export const MOVE_SHORT_LABELS: Record<MoveKind, string> = {
  "dolly-zoom-in": "In (I)",
  "dolly-zoom-out": "Out (O)",
  "zoom-in": "In (Z)",
  "zoom-out": "Out (X)",
  "pan-left": "Left (L)",
  "pan-right": "Right (P)",
  "pan-top": "Top (T)",
  "pan-bottom": "Bottom (B)",
  "roll-left": "Left (,)",
  "roll-right": "Right (.)",
};
// Row groupings for the popover: [negative-direction kind, positive-direction kind, row label].
export const MOVE_ROWS = [
  ["dolly-zoom-out", "dolly-zoom-in", "Dolly zoom"],
  ["zoom-out", "zoom-in", "Zoom"],
  ["pan-top", "pan-bottom", "Tilt / pitch"],
  ["pan-left", "pan-right", "Pan / yaw"],
  ["roll-left", "roll-right", "Roll"],
] as const;
// How fast each move progresses per second while held.
export const MOVE_RATES: Record<MoveKind, number> = {
  "dolly-zoom-in": 2,
  "dolly-zoom-out": 2,
  "zoom-in": 14,
  "zoom-out": 14,
  "pan-left": 24,
  "pan-right": 24,
  "pan-top": 24,
  "pan-bottom": 24,
  "roll-left": 24,
  "roll-right": 24,
};
export const MIN_FOV = 8;
export const MAX_FOV = 100;
export const MIN_DOLLY_DIST = 0.5;
export const MAX_DOLLY_DIST = 10;

export type HoldState = {
  kind: MoveKind;
  k?: number; // dolly-zoom-in/out only: apparent-size constant fixed at grab time
};

// Whip moves: one click plays a short, eased, self-terminating sweep —
// unlike a MoveKind hold, they don't run for as long as you hold them down.
export type WhipKind = "whip-pan-left" | "whip-pan-right" | "whip-dolly-zoom-in" | "whip-dolly-zoom-out";
export const WHIP_SHORT_LABELS: Record<WhipKind, string> = {
  "whip-pan-left": "Left",
  "whip-pan-right": "Right",
  "whip-dolly-zoom-in": "In",
  "whip-dolly-zoom-out": "Out",
};
export const WHIP_ROWS = [
  ["whip-dolly-zoom-out", "whip-dolly-zoom-in", "Dolly zoom"],
  ["whip-pan-left", "whip-pan-right", "Pan"],
] as const;
export const WHIP_DURATION_MS = 220;
export const WHIP_PAN_ANGLE_DEG = 45;
export const WHIP_DOLLY_FACTOR = 2; // whip-in halves distance to focus, whip-out doubles it

export function easeInOutCubic(t: number) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export type WhipState = {
  kind: WhipKind;
  start: number; // performance.now() at click
  from: number; // starting rotation.y (pan) or distance-to-focus (dolly)
  to: number; // eased target for the same quantity
  k?: number; // dolly only: apparent-size constant fixed at click, as with HoldState
  focus?: THREE.Vector3; // dolly only
  dir?: THREE.Vector3; // dolly only: fixed unit vector from focus out to the camera's start position
};

/**
 * Drives whichever camera move is currently held by mutating the camera's
 * live Object3D/PerspectiveCamera directly every frame (not via React state
 * — that would mean a re-render per frame). `holdRef` is written from
 * outside (keyboard/mouse handlers in StageScene) and read here every
 * frame; `nodesRef`/`cameraIdRef` are dereferenced inside useFrame rather
 * than resolved by the caller during render, since reading a ref's
 * `.current` in a render body is unsound (see the syncSelectedTransform
 * comment below for the same reasoning).
 */
export function HoldMoveAnimator({
  nodesRef,
  cameraIdRef,
  camRef,
  holdRef,
}: {
  nodesRef: React.RefObject<Map<number, THREE.Object3D>>;
  cameraIdRef: React.RefObject<number | null>;
  camRef: React.RefObject<THREE.PerspectiveCamera | null>;
  holdRef: React.RefObject<HoldState | null>;
}) {
  // Reused every frame instead of `new THREE.Vector3()` inside useFrame —
  // allocating there was GC pressure on every single frame of a held dolly
  // move (zoom/pan don't allocate anything per frame, which is why only
  // dolly ever jittered).
  const dirRef = useRef(new THREE.Vector3());
  const focusRef = useRef(new THREE.Vector3(0, 1, 0));

  useFrame((_, delta) => {
    const hold = holdRef.current;
    const cameraId = cameraIdRef.current;
    if (!hold || cameraId === null) return;
    const camNode = nodesRef.current.get(cameraId);
    const cam = camRef.current;
    if (!camNode || !cam) return;

    const rate = MOVE_RATES[hold.kind];

    if (hold.kind === "zoom-in" || hold.kind === "zoom-out") {
      // FOV only — a plain optical zoom, camera stays put.
      const sign = hold.kind === "zoom-in" ? -1 : 1;
      cam.fov = THREE.MathUtils.clamp(cam.fov + sign * rate * delta, MIN_FOV, MAX_FOV);
      cam.updateProjectionMatrix();
    } else if (hold.kind === "pan-left" || hold.kind === "pan-right") {
      // Rotate in place — position/FOV untouched, matches swinging a camera
      // on a fixed tripod head.
      const sign = hold.kind === "pan-right" ? 1 : -1;
      camNode.rotation.y += sign * THREE.MathUtils.degToRad(rate * delta);
    } else if (hold.kind === "pan-top" || hold.kind === "pan-bottom") {
      // Tilt — same idea as pan, but around the local X axis.
      const sign = hold.kind === "pan-top" ? 1 : -1;
      camNode.rotation.x += sign * THREE.MathUtils.degToRad(rate * delta);
    } else if (hold.kind === "roll-left" || hold.kind === "roll-right") {
      // Roll — rotate around the local Z axis.
      const sign = hold.kind === "roll-right" ? 1 : -1;
      camNode.rotation.z += sign * THREE.MathUtils.degToRad(rate * delta);
    } else if ((hold.kind === "dolly-zoom-in" || hold.kind === "dolly-zoom-out") && hold.k !== undefined) {
      // Move along the focus axis while adjusting FOV to compensate, so the
      // focus point stays the same apparent size and the background warps —
      // the actual Vertigo/"trombone" effect, not a plain push-in/pull-out.
      // Derivation: apparent size ∝ 1 / (distance · tan(fov/2)), so holding
      // that product constant (k, fixed at grab time) gives fov from dist.
      //
      // Must track straight toward/away from the focus point, NOT the
      // camera's facing direction — the camera is basically never aimed
      // exactly at the focus (even the default pose is off by a few
      // degrees, more so after a pan/tilt/roll). Sliding along facing-
      // direction instead of the to-focus radius let position drift past
      // the ray's closest approach to the focus; once past that point,
      // moving further in the same fixed forward direction *increased*
      // distance-to-focus while the loop still thought it was dollying in,
      // so it kept pushing forward — a feedback runaway on long holds.
      const sign = hold.kind === "dolly-zoom-in" ? -1 : 1;
      const focus = focusRef.current;
      const dir = dirRef.current.subVectors(focus, camNode.position).normalize();
      const dist = camNode.position.distanceTo(focus);
      const newDist = THREE.MathUtils.clamp(dist + sign * rate * delta, MIN_DOLLY_DIST, MAX_DOLLY_DIST);
      camNode.position.addScaledVector(dir, dist - newDist);
      cam.fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan(hold.k / newDist)), MIN_FOV, MAX_FOV);
      cam.updateProjectionMatrix();
    }
  });

  return null;
}

/** Drives a whip move: unlike HoldMoveAnimator, this runs to completion on
 * its own timer once started — from/to and duration are fixed at click time
 * (startWhip), so this component just interpolates between them every frame
 * with an ease-in/ease-out curve and clears itself (and calls onSettled)
 * when the timer runs out. */
export function WhipMoveAnimator({
  nodesRef,
  cameraIdRef,
  camRef,
  whipRef,
  onSettled,
}: {
  nodesRef: React.RefObject<Map<number, THREE.Object3D>>;
  cameraIdRef: React.RefObject<number | null>;
  camRef: React.RefObject<THREE.PerspectiveCamera | null>;
  whipRef: React.RefObject<WhipState | null>;
  onSettled: () => void;
}) {
  useFrame(() => {
    const whip = whipRef.current;
    const cameraId = cameraIdRef.current;
    if (!whip || cameraId === null) return;
    const camNode = nodesRef.current.get(cameraId);
    const cam = camRef.current;
    if (!camNode || !cam) return;

    const t = Math.min((performance.now() - whip.start) / WHIP_DURATION_MS, 1);
    const eased = easeInOutCubic(t);

    if (whip.kind === "whip-pan-left" || whip.kind === "whip-pan-right") {
      camNode.rotation.y = whip.from + (whip.to - whip.from) * eased;
    } else if (whip.k !== undefined && whip.focus && whip.dir) {
      const dist = whip.from + (whip.to - whip.from) * eased;
      camNode.position.copy(whip.focus).addScaledVector(whip.dir, dist);
      cam.fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan(whip.k / dist)), MIN_FOV, MAX_FOV);
      cam.updateProjectionMatrix();
    }

    if (t >= 1) {
      whipRef.current = null;
      onSettled();
    }
  });

  return null;
}

/**
 * Fly controls for the camera while looking through it: W/A/S/D move along
 * the view (Q/E down/up, Shift for boost), and holding the right mouse button
 * while dragging looks around. F + primary drag and the Drag to look
 * toggle offer the same control without a secondary mouse button.
 * Like the move animators, it mutates the
 * camera's live node directly every frame and only writes back to React
 * state (`onSettled`) once the input stops, so there's no re-render per frame.
 * Look gestures are intercepted before gizmos and click-to-select.
 * Does nothing outside camera view, and yields to a whip
 * move that's mid-flight since both drive the same node.
 */
export function FlyController({
  active,
  dragLookEnabled,
  nodesRef,
  cameraIdRef,
  whipRef,
  onSettled,
}: {
  active: boolean;
  dragLookEnabled: boolean;
  nodesRef: React.RefObject<Map<number, THREE.Object3D>>;
  cameraIdRef: React.RefObject<number | null>;
  whipRef: React.RefObject<WhipState | null>;
  onSettled: () => void;
}) {
  const canvas = useThree((s) => s.gl.domElement);
  const keys = useRef(new Set<string>());
  const input = useRef<FlyInput>({ forward: 0, right: 0, up: 0 });
  const wasMoving = useRef(false);
  const onSettledRef = useRef(onSettled);
  useEffect(() => {
    onSettledRef.current = onSettled;
  }, [onSettled]);

  useEffect(() => {
    if (!active) return;
    const pressed = keys.current;
    let lookPointerId: number | null = null;
    let lookButton = 2;
    let suppressClick = false;
    let lastX = 0;
    let lastY = 0;
    const originalCursor = canvas.style.cursor;
    const updateCursor = () => {
      canvas.style.setProperty("cursor", lookPointerId !== null ? "grabbing" : dragLookEnabled || pressed.has("KeyF") ? "grab" : originalCursor);
    };
    const stopLooking = () => {
      if (lookPointerId === null) return;
      const pointerId = lookPointerId;
      lookPointerId = null;
      if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
      updateCursor();
      onSettledRef.current();
    };
    updateCursor();

    const cameraNode = () => {
      const id = cameraIdRef.current;
      return id === null ? undefined : nodesRef.current.get(id);
    };
    const flushMoving = () => {
      if (wasMoving.current) {
        wasMoving.current = false;
        onSettledRef.current();
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      pressed.add(e.code);
      if (e.code === "KeyF") {
        e.preventDefault();
        updateCursor();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      pressed.delete(e.code);
      if (e.code === "KeyF") {
        if (!dragLookEnabled && lookButton === 0) stopLooking();
        updateCursor();
      }
    };
    const onBlur = () => {
      pressed.clear();
      stopLooking();
      updateCursor();
      flushMoving();
    };
    const onPointerDown = (e: PointerEvent) => {
      suppressClick = false;
      if (e.button !== 2 && !(e.button === 0 && (dragLookEnabled || pressed.has("KeyF")))) return;
      if (lookPointerId !== null) return;
      // Capture before the scene/gizmo handlers, so a look drag cannot
      // select or manipulate a prop beneath the pointer.
      e.preventDefault();
      e.stopImmediatePropagation();
      suppressClick = true;
      lookPointerId = e.pointerId;
      lookButton = e.button;
      lastX = e.clientX;
      lastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
      updateCursor();
    };
    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerId !== lookPointerId) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      const node = cameraNode();
      if (node && !whipRef.current) lookStep(node.quaternion, dx, dy);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerId !== lookPointerId) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      stopLooking();
    };
    const onLostPointerCapture = (e: PointerEvent) => {
      if (e.pointerId === lookPointerId) stopLooking();
    };
    const onClick = (e: MouseEvent) => {
      if (!suppressClick) return;
      suppressClick = false;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const onContextMenu = (e: Event) => e.preventDefault();

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    canvas.addEventListener("pointerdown", onPointerDown, true);
    canvas.addEventListener("pointermove", onPointerMove, true);
    canvas.addEventListener("pointerup", onPointerUp, true);
    canvas.addEventListener("pointercancel", onPointerUp, true);
    canvas.addEventListener("lostpointercapture", onLostPointerCapture);
    canvas.addEventListener("click", onClick, true);
    canvas.addEventListener("contextmenu", onContextMenu);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      canvas.removeEventListener("pointerdown", onPointerDown, true);
      canvas.removeEventListener("pointermove", onPointerMove, true);
      canvas.removeEventListener("pointerup", onPointerUp, true);
      canvas.removeEventListener("pointercancel", onPointerUp, true);
      canvas.removeEventListener("lostpointercapture", onLostPointerCapture);
      canvas.removeEventListener("click", onClick, true);
      canvas.removeEventListener("contextmenu", onContextMenu);
      pressed.clear();
      stopLooking();
      canvas.style.setProperty("cursor", originalCursor);
      flushMoving();
    };
  }, [active, dragLookEnabled, canvas, cameraIdRef, nodesRef, whipRef]);

  useFrame((_, delta) => {
    if (!active) return;
    const pressed = keys.current;
    const axis = (pos: string, neg: string) => (pressed.has(pos) ? 1 : 0) - (pressed.has(neg) ? 1 : 0);
    const i = input.current;
    i.forward = axis("KeyW", "KeyS");
    i.right = axis("KeyD", "KeyA");
    i.up = axis("KeyE", "KeyQ");

    const moving = hasFlyInput(i);
    const cameraId = cameraIdRef.current;
    const node = cameraId === null ? undefined : nodesRef.current.get(cameraId);
    if (moving && node && !whipRef.current) {
      const boost = pressed.has("ShiftLeft") || pressed.has("ShiftRight") ? FLY_BOOST : 1;
      // capped so a stalled frame (tab switch, GC hitch) can't lurch the camera
      flyStep(node.position, node.quaternion, i, FLY_SPEED * boost, Math.min(delta, MAX_FLY_DELTA));
    }
    if (wasMoving.current && !moving) onSettledRef.current();
    wasMoving.current = moving;
  });

  return null;
}
