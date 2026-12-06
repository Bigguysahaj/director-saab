import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CastPanel } from "./CastPanel";

afterEach(cleanup);

const ANA = {
  id: "a",
  name: "Ana",
  photo: "",
  shots: {},
  stageColor: null,
  sheet: "/ana-sheet.png",
  closeup: "",
  candidates: [],
};

function setup(patchStatus = 200) {
  const onAssign = vi.fn();
  const patches: { url: string; body: unknown }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === "/api/cast" && !init?.method) return Response.json([ANA]);
    if (init?.method === "PATCH") {
      const body = JSON.parse(String(init.body));
      patches.push({ url, body });
      return Response.json(patchStatus === 200 ? { ...ANA, ...body } : { error: "no" }, { status: patchStatus });
    }
    return new Response("no", { status: 500 });
  });
  const props = {
    open: true,
    onToggle: () => {},
    canAssign: true,
    assignedId: null as string | null,
    mannequinColor: "#c65d3b",
    onAssign,
  };
  const view = render(<CastPanel {...props} />);
  return { onAssign, patches, props, ...view };
}

describe("CastPanel assignment", () => {
  it("copies the mannequin color onto the member, and clears it on unassign", async () => {
    const { onAssign, patches, props, rerender } = setup();
    fireEvent.click(await screen.findByRole("button", { name: /Ana/ }));
    expect(onAssign).toHaveBeenCalledWith("a");
    await waitFor(() => expect(patches).toEqual([{ url: "/api/cast/a", body: { stageColor: "#c65d3b" } }]));

    rerender(<CastPanel {...props} assignedId="a" />);
    fireEvent.click(screen.getByRole("button", { name: /Ana/ }));
    expect(onAssign).toHaveBeenLastCalledWith(null);
    await waitFor(() => expect(patches[1]).toEqual({ url: "/api/cast/a", body: { stageColor: null } }));
  });

  it("still assigns on stage when the roster write fails", async () => {
    const { onAssign, patches } = setup(500);
    fireEvent.click(await screen.findByRole("button", { name: /Ana/ }));
    expect(onAssign).toHaveBeenCalledWith("a");
    await waitFor(() => expect(patches).toEqual([{ url: "/api/cast/a", body: { stageColor: "#c65d3b" } }]));
  });

  it("does not write a color when no mannequin is selected", async () => {
    const onAssign = vi.fn();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json([ANA]));
    render(
      <CastPanel open onToggle={() => {}} canAssign={false} assignedId={null} mannequinColor="#c65d3b" onAssign={onAssign} />,
    );
    const ana = await screen.findByRole("button", { name: /Ana/ }) as HTMLButtonElement;
    expect(ana.disabled).toBe(true);
    fireEvent.click(ana);
    expect(onAssign).not.toHaveBeenCalled();
    expect(vi.mocked(fetch).mock.calls.some((call) => (call[1] as RequestInit | undefined)?.method === "PATCH")).toBe(false);
  });
});
