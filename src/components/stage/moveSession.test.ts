import { describe, expect, it } from "vitest";
import { holdPressed, whipPressed } from "./moveSession";

describe("holdPressed", () => {
  it("ignores a repeat of the hold already running, so a dolly zoom keeps the size constant it grabbed", () => {
    expect(holdPressed({ hold: "dolly-zoom-in", whip: null }, "dolly-zoom-in")).toBeNull();
    expect(holdPressed({ hold: "pan-left", whip: null }, "pan-left")).toBeNull();
  });

  it("does not cancel an in-flight whip when the repeat is ignored", () => {
    const session = { hold: "dolly-zoom-in" as const, whip: "whip-pan-right" as const };
    expect(holdPressed(session, "dolly-zoom-in")).toBeNull();
    expect(session.whip).toBe("whip-pan-right");
  });

  it("replaces a different hold and clears a whip, including the opposite dolly direction", () => {
    expect(holdPressed({ hold: "zoom-in", whip: "whip-pan-left" }, "pan-right")).toEqual({
      hold: "pan-right",
      whip: null,
    });
    expect(holdPressed({ hold: "dolly-zoom-in", whip: null }, "dolly-zoom-out")).toEqual({
      hold: "dolly-zoom-out",
      whip: null,
    });
  });

  it("starts a hold from idle", () => {
    expect(holdPressed({ hold: null, whip: null }, "roll-left")).toEqual({ hold: "roll-left", whip: null });
  });
});

describe("whipPressed", () => {
  it("lets the whip already playing finish, and does not clear a hold on that ignored click", () => {
    const session = { hold: "zoom-out" as const, whip: "whip-pan-left" as const };
    expect(whipPressed(session, "whip-pan-right")).toBeNull();
    expect(whipPressed(session, "whip-pan-left")).toBeNull();
    expect(session).toEqual({ hold: "zoom-out", whip: "whip-pan-left" });
  });

  it("cancels a hold when a whip starts", () => {
    expect(whipPressed({ hold: "dolly-zoom-in", whip: null }, "whip-dolly-zoom-out")).toEqual({
      hold: null,
      whip: "whip-dolly-zoom-out",
    });
    expect(whipPressed({ hold: null, whip: null }, "whip-pan-right")).toEqual({
      hold: null,
      whip: "whip-pan-right",
    });
  });
});
