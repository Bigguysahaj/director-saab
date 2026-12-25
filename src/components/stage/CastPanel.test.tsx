import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CastPanel } from "./CastPanel";

afterEach(cleanup);

const CAST: Record<string, object[]> = {
  "/api/cast?project=film-a": [{ id: "a", name: "Ana", photo: "", shots: {}, stageColor: null, sheet: "/ana.png", closeup: "", candidates: [] }],
  "/api/cast?project=film-b": [{ id: "b", name: "Ben", photo: "", shots: {}, stageColor: null, sheet: "/ben.png", closeup: "", candidates: [] }],
};

function setup() {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => Response.json(CAST[String(url)] ?? []));
  const props = { projectId: "film-a", open: true, onToggle: () => {}, canAssign: true, assignedId: null as string | null, onAssign: vi.fn() };
  return { props, view: render(<CastPanel {...props} />) };
}

const member = (name: string) => screen.findByRole("button", { name: new RegExp(name) }) as Promise<HTMLButtonElement>;

it("lists the open project's cast and follows a project switch", async () => {
  const { props, view } = setup();
  await member("Ana");
  view.rerender(<CastPanel {...props} projectId="film-b" />);
  await member("Ben");
  await waitFor(() => expect(screen.queryByRole("button", { name: /Ana/ })).toBeNull());
});

it("assigns a member, and unassigns them on a second click", async () => {
  const { props, view } = setup();
  fireEvent.click(await member("Ana"));
  expect(props.onAssign).toHaveBeenLastCalledWith("a");
  view.rerender(<CastPanel {...props} assignedId="a" />);
  fireEvent.click(await member("Ana"));
  expect(props.onAssign).toHaveBeenLastCalledWith(null);
});

it("can't assign anyone until a mannequin is selected", async () => {
  const { props, view } = setup();
  view.rerender(<CastPanel {...props} canAssign={false} />);
  expect((await member("Ana")).disabled).toBe(true);
  expect(screen.getByText("Select a mannequin to assign")).toBeTruthy();
});
