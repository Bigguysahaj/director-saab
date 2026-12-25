import { cleanup, render } from "@testing-library/react";
import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HoldMoveAnimator, MAX_DOLLY_DIST, MAX_FOV, MIN_DOLLY_DIST, MIN_FOV, WHIP_DURATION_MS, WhipMoveAnimator,
  type MoveKind, type WhipState,
} from "./cameraMoves";

// The animators only need the frame callback, so the tests run frames by hand.
let frame: (state: null, delta: number) => void;
vi.mock("@react-three/fiber", () => ({
  useFrame: (callback: typeof frame) => { frame = callback; },
  useThree: () => null,
}));

afterEach(cleanup);

const FOCUS = new THREE.Vector3(0, 1, 0);

function camera(position: [number, number, number], fov = 40) {
  const node = new THREE.Object3D();
  node.position.set(...position);
  const cam = new THREE.PerspectiveCamera(fov);
  return { node, cam, refs: { nodesRef: { current: new Map([[1, node]]) }, cameraIdRef: { current: 1 }, camRef: { current: cam } } };
}

/** Holds a move for `seconds`, in tenth-of-a-second frames. */
function hold(rig: ReturnType<typeof camera>, kind: MoveKind, seconds: number, k?: number) {
  render(<HoldMoveAnimator {...rig.refs} holdRef={{ current: { kind, k } }} />);
  for (let i = 0; i < Math.round(seconds * 10); i++) frame(null, 0.1);
}

const sizeOf = (distance: number, fov: number) => distance * Math.tan(THREE.MathUtils.degToRad(fov) / 2);

describe("held camera moves", () => {
  it("stops zooming at the lens limits", () => {
    const rig = camera([0, 1, 4]);
    hold(rig, "zoom-in", 1);
    expect(rig.cam.fov).toBeCloseTo(26);
    hold(rig, "zoom-in", 20);
    expect(rig.cam.fov).toBe(MIN_FOV);
    hold(rig, "zoom-out", 20);
    expect(rig.cam.fov).toBe(MAX_FOV);
  });

  it("dollies along the line to the focus, keeping it the same size", () => {
    const rig = camera([3, 1, 4]);
    rig.node.rotation.y = 1; // aimed away from the focus, which must not matter
    const k = sizeOf(5, 40);
    hold(rig, "dolly-zoom-in", 1, k);
    expect(rig.node.position.toArray()).toEqual([expect.closeTo(1.8), expect.closeTo(1), expect.closeTo(2.4)]);
    expect(sizeOf(rig.node.position.distanceTo(FOCUS), rig.cam.fov)).toBeCloseTo(k);
  });

  it("never dollies through the focus or past the far limit on a long hold", () => {
    const rig = camera([0, 1, 4]);
    hold(rig, "dolly-zoom-in", 20, sizeOf(4, 40));
    expect(rig.node.position.z).toBeCloseTo(MIN_DOLLY_DIST);
    hold(rig, "dolly-zoom-out", 20, sizeOf(4, 40));
    expect(rig.node.position.z).toBeCloseTo(MAX_DOLLY_DIST);
  });

  it("turns the camera the way each button says", () => {
    const turn = THREE.MathUtils.degToRad(12);
    const turned = (kind: MoveKind) => {
      const rig = camera([0, 1, 4]);
      hold(rig, kind, 0.5);
      return rig.node.rotation.toArray().slice(0, 3).map((r) => Number(((r as number) / turn).toFixed(3)) + 0);
    };
    expect(turned("pan-right")).toEqual([0, 1, 0]);
    expect(turned("pan-left")).toEqual([0, -1, 0]);
    expect(turned("pan-top")).toEqual([1, 0, 0]);
    expect(turned("pan-bottom")).toEqual([-1, 0, 0]);
    expect(turned("roll-right")).toEqual([0, 0, 1]);
    expect(turned("roll-left")).toEqual([0, 0, -1]);
  });
});

describe("whip moves", () => {
  function whip(rig: ReturnType<typeof camera>, state: WhipState) {
    const whipRef = { current: state as WhipState | null };
    const onSettled = vi.fn();
    render(<WhipMoveAnimator {...rig.refs} whipRef={whipRef} onSettled={onSettled} />);
    return { whipRef, onSettled };
  }

  it("lands exactly on the target and saves once, even after a late frame", () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    const rig = camera([0, 1, 4]);
    const { whipRef, onSettled } = whip(rig, { kind: "whip-pan-right", start: 1000, from: 0.2, to: 1 });
    now.mockReturnValue(1000 + WHIP_DURATION_MS / 2);
    frame(null, 0.1);
    expect(rig.node.rotation.y).toBeCloseTo(0.6);
    expect(onSettled).not.toHaveBeenCalled();

    now.mockReturnValue(5000);
    frame(null, 0.1);
    frame(null, 0.1);
    expect(rig.node.rotation.y).toBeCloseTo(1);
    expect(whipRef.current).toBeNull();
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it("keeps the focus the same size through a whip dolly", () => {
    vi.spyOn(performance, "now").mockReturnValue(5000);
    const rig = camera([0, 1, 4]);
    const k = sizeOf(4, 40);
    whip(rig, { kind: "whip-dolly-zoom-in", start: 0, from: 4, to: 2, k, focus: FOCUS, dir: new THREE.Vector3(0, 0, 1) });
    frame(null, 0.1);
    expect(rig.node.position.z).toBeCloseTo(2);
    expect(sizeOf(2, rig.cam.fov)).toBeCloseTo(k);
  });
});
