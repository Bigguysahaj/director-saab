import { describe, expect, it } from "vitest";
import { TIMELINE_DURATION } from "./types";
import { togglePlayback } from "./playback";

describe("togglePlayback", () => {
  it("starts and pauses in the middle without moving the playhead", () => {
    expect(togglePlayback(false, 3.4, TIMELINE_DURATION)).toEqual({ isPlaying: true, time: 3.4 });
    expect(togglePlayback(true, 3.4, TIMELINE_DURATION)).toEqual({ isPlaying: false, time: 3.4 });
  });

  it("restarts from 0 when play is pressed at or past the end", () => {
    expect(togglePlayback(false, TIMELINE_DURATION, TIMELINE_DURATION)).toEqual({ isPlaying: true, time: 0 });
    expect(togglePlayback(false, TIMELINE_DURATION + 1, TIMELINE_DURATION)).toEqual({ isPlaying: true, time: 0 });
  });

  it("pauses at the end instead of jumping back to 0", () => {
    expect(togglePlayback(true, TIMELINE_DURATION, TIMELINE_DURATION)).toEqual({ isPlaying: false, time: TIMELINE_DURATION });
  });

  it("does not restart a hair before the end", () => {
    expect(togglePlayback(false, TIMELINE_DURATION - 0.001, TIMELINE_DURATION)).toEqual({
      isPlaying: true,
      time: TIMELINE_DURATION - 0.001,
    });
  });
});
