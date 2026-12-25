import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const dir = import.meta.dirname;
const sceneSource = readFileSync(path.join(dir, "StageScene.tsx"), "utf8");

describe("StageScene split (ENG-067)", () => {
  it("sceneObjects exports the scene object components", async () => {
    const mod = await import("./sceneObjects");
    for (const name of ["ShapeProp", "Purse", "LightStand", "WindMachine", "CameraMarker"]) {
      expect(typeof (mod as Record<string, unknown>)[name], name).toBe("function");
    }
  });

  it("cameraMoves exports the camera move drivers and constants", async () => {
    const mod = (await import("./cameraMoves")) as Record<string, unknown>;
    for (const name of ["HoldMoveAnimator", "WhipMoveAnimator", "FlyController"]) {
      expect(typeof mod[name], name).toBe("function");
    }
    for (const name of ["MOVE_KEYS", "MOVE_ROWS", "WHIP_ROWS"]) {
      expect(mod[name], name).toBeDefined();
    }
  });

  it("StageScene.tsx is under 1,400 lines and no longer defines the moved components", () => {
    expect(sceneSource.split("\n").length).toBeLessThan(1400);
    for (const name of ["ShapeProp", "Purse", "LightStand", "WindMachine", "CameraMarker", "HoldMoveAnimator", "WhipMoveAnimator", "FlyController"]) {
      expect(sceneSource, name).not.toMatch(new RegExp(`function ${name}\\b`));
    }
  });
});

describe("recorder state (ENG-069)", () => {
  it("StageScene replaces the scattered recorder flags with one state", () => {
    for (const name of ["isRecording", "recordingTake", "autoEnteredCameraView"]) {
      expect(sceneSource, name).not.toMatch(new RegExp(`\\b${name}\\b`));
    }
    expect(sceneSource).toMatch(/recorderReducer/);
  });
});
