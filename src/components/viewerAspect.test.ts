import { describe, expect, it } from "vitest";
import { viewerAspect } from "./viewerAspect";

describe("viewerAspect", () => {
  it("shows a reopened take's frame, not the in-flight job or the controls", () => {
    expect(viewerAspect({
      pending: true,
      pendingAspect: "9:16",
      controlAspect: "16:9",
      status: "in_progress",
      submittedAspect: "1:1",
    })).toBe("9:16");
  });

  it("keeps the submitted aspect while a job is running after the control changes", () => {
    expect(viewerAspect({
      pending: false,
      controlAspect: "16:9",
      status: "in_progress",
      submittedAspect: "1:1",
    })).toBe("1:1");
    expect(viewerAspect({
      pending: false,
      controlAspect: "16:9",
      status: "completed",
      submittedAspect: "4:3",
    })).toBe("4:3");
  });

  it("ignores a finished submission once the studio is idle", () => {
    expect(viewerAspect({
      pending: false,
      controlAspect: "16:9",
      status: "idle",
      submittedAspect: "1:1",
    })).toBe("16:9");
  });

  it("falls back to 16:9 when a reopened take and the controls have no aspect", () => {
    expect(viewerAspect({ pending: true, status: "idle" })).toBe("16:9");
    expect(viewerAspect({ pending: false, status: "pending" })).toBe("16:9");
  });
});
