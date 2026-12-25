import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AddFromSheetForm } from "./AddFromSheet";

afterEach(cleanup);

let calls: { method: string; url: string; body: string }[];

/** Answers each method with the given status; the body only matters for POST and PATCH. */
function setup(status: { POST?: number; PATCH?: number } = {}) {
  calls = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const method = init?.method ?? "GET";
    calls.push({ method, url: String(url), body: String(init?.body) });
    return Response.json({ id: "cast-1", name: "Ana" }, { status: status[method as "POST"] ?? 200 });
  });
  const onAdded = vi.fn();
  render(<AddFromSheetForm onAdded={onAdded} onCancel={() => {}} />);
  return onAdded;
}

const add = () => screen.getByRole("button", { name: "Add" }) as HTMLButtonElement;

function pick(label: string, type: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { files: [new File(["x"], "sheet", { type })] } });
}

async function fill() {
  fireEvent.change(screen.getByLabelText("Cast member name"), { target: { value: "  Ana  " } });
  pick("Character sheet", "image/webp");
  await waitFor(() => expect(add().disabled).toBe(false));
}

describe("AddFromSheetForm", () => {
  it("creates the member, then uploads the sheet and close-up", async () => {
    const onAdded = setup();
    await fill();
    pick("Close-up (optional)", "image/jpeg");
    await screen.findByRole("img", { name: "Close-up (optional)" });
    fireEvent.click(add());
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith({ id: "cast-1", name: "Ana" }));
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(["POST /api/cast", "PATCH /api/cast/cast-1"]);
    expect(JSON.parse(calls[0].body)).toEqual({ name: "Ana" });
    expect(JSON.parse(calls[1].body)).toEqual({ sheet: "data:image/webp;base64,eA==", closeup: "data:image/jpeg;base64,eA==" });
  });

  it("refuses a file that isn't PNG, JPEG or WebP", async () => {
    setup();
    fireEvent.change(screen.getByLabelText("Cast member name"), { target: { value: "Ana" } });
    for (const type of ["image/gif", ""]) {
      pick("Character sheet", type);
      expect((await screen.findByRole("alert")).textContent).toMatch(/PNG, JPEG or WebP/);
      expect(add().disabled).toBe(true);
    }
  });

  it("uploads nothing when the member can't be created", async () => {
    const onAdded = setup({ POST: 400 });
    await fill();
    fireEvent.click(add());
    expect((await screen.findByRole("alert")).textContent).toMatch(/create cast member/i);
    expect(calls.map((c) => c.method)).toEqual(["POST"]);
    expect(onAdded).not.toHaveBeenCalled();
  });

  it("removes the new member again when the sheet upload fails", async () => {
    const onAdded = setup({ PATCH: 500 });
    await fill();
    fireEvent.click(add());
    expect((await screen.findByRole("alert")).textContent).toMatch(/update cast member/i);
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(["POST /api/cast", "PATCH /api/cast/cast-1", "DELETE /api/cast/cast-1"]);
    expect(onAdded).not.toHaveBeenCalled();
  });
});
