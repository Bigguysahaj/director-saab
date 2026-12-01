import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Timeline } from "./Timeline";

afterEach(cleanup);

function renderTimeline(onScrub = vi.fn()) {
  render(
    <Timeline
      duration={8}
      playheadTime={1}
      onScrub={onScrub}
      isPlaying={false}
      onTogglePlay={vi.fn()}
      keyframeTimes={[2]}
      canKeyframe
      hasKeyframeAtPlayhead={false}
      onAddKey={vi.fn()}
      onDeleteKey={vi.fn()}
    />,
  );
  const track = document.querySelector(".cursor-pointer") as HTMLElement;
  track.getBoundingClientRect = () => ({
    left: 100, width: 800, top: 0, height: 24, right: 900, bottom: 24, x: 100, y: 0, toJSON() { return {}; },
  });
  track.setPointerCapture = () => {};
  track.releasePointerCapture = () => {};
  return { track, onScrub };
}

it("snaps a scrub to the nearest tenth and clamps it to the timeline", () => {
  const { track, onScrub } = renderTimeline();
  fireEvent.pointerDown(track, { clientX: 500, pointerId: 1 }); // (400/800)*8 = 4
  fireEvent.pointerDown(track, { clientX: 205, pointerId: 1 }); // (105/800)*8 = 1.05 → 1.1
  fireEvent.pointerDown(track, { clientX: 0, pointerId: 1 });
  fireEvent.pointerDown(track, { clientX: 2000, pointerId: 1 });
  expect(onScrub.mock.calls.map((call) => call[0])).toEqual([4, 1.1, 0, 8]);
});

it("scrubs while the pointer is down and ignores moves after release", () => {
  const { track, onScrub } = renderTimeline();
  fireEvent.pointerDown(track, { clientX: 500, pointerId: 1 });
  fireEvent.pointerMove(track, { clientX: 600, pointerId: 1 });
  fireEvent.pointerUp(track, { pointerId: 1 });
  fireEvent.pointerMove(track, { clientX: 700, pointerId: 1 });
  expect(onScrub.mock.calls.map((call) => call[0])).toEqual([4, 5]);
  expect((screen.getByRole("button", { name: "+ Key" }) as HTMLButtonElement).disabled).toBe(false);
  expect((screen.getByRole("button", { name: "− Key" }) as HTMLButtonElement).disabled).toBe(true);
});
