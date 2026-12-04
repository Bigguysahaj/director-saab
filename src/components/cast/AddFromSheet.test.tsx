import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AddFromSheetForm } from "./AddFromSheet";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const saved = {
  id: "cast-1",
  name: "Ana",
  photo: "",
  shots: {},
  stageColor: null,
  sheet: "/sheet.webp",
  closeup: "",
  candidates: [],
};

function requests() {
  return vi.mocked(fetch).mock.calls.map(([url, init]) => ({
    url: String(url),
    method: (init as RequestInit | undefined)?.method ?? "GET",
    body: (init as RequestInit | undefined)?.body,
  }));
}

async function fillSheet(name: string, type: string) {
  fireEvent.change(screen.getByLabelText("Cast member name"), { target: { value: name } });
  fireEvent.change(screen.getByLabelText("Character sheet"), {
    target: { files: [new File(["sheet"], "sheet", { type })] },
  });
  await waitFor(() => expect((screen.getByRole("button", { name: "Add" }) as HTMLButtonElement).disabled).toBe(false));
}

describe("AddFromSheetForm", () => {
  it("trims the name, saves a webp sheet, and omits an empty close-up", async () => {
    const onAdded = vi.fn();
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST") return Response.json({ id: "cast-1", name: "Ana" });
      return Response.json(saved);
    }));
    render(<AddFromSheetForm onAdded={onAdded} onCancel={() => {}} />);
    await fillSheet("  Ana  ", "image/webp");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => expect(onAdded).toHaveBeenCalledWith(saved));
    const post = requests().find((call) => call.method === "POST");
    expect(post?.url).toBe("/api/cast");
    expect(JSON.parse(String(post?.body))).toEqual({ name: "Ana" });
    const patch = requests().find((call) => call.method === "PATCH");
    expect(patch?.url).toBe("/api/cast/cast-1");
    const body = JSON.parse(String(patch?.body));
    expect(body.sheet).toMatch(/^data:image\/webp;base64,/);
    expect(body.closeup).toBeUndefined();
    expect(requests().some((call) => call.method === "DELETE")).toBe(false);
  });

  it("sends a jpeg close-up with the sheet", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST") return Response.json({ id: "cast-1", name: "Ana" });
      return Response.json({ ...saved, closeup: "/closeup.jpg" });
    }));
    render(<AddFromSheetForm onAdded={vi.fn()} onCancel={() => {}} />);
    await fillSheet("Ana", "image/png");
    fireEvent.change(screen.getByLabelText("Close-up (optional)"), {
      target: { files: [new File(["close"], "close.jpg", { type: "image/jpeg" })] },
    });
    await screen.findByRole("img", { name: "Close-up (optional)" });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => expect(requests().some((call) => call.method === "PATCH")).toBe(true));
    const body = JSON.parse(String(requests().find((call) => call.method === "PATCH")?.body));
    expect(body.sheet).toMatch(/^data:image\/png;base64,/);
    expect(body.closeup).toMatch(/^data:image\/jpeg;base64,/);
  });

  it("rejects a gif and a file with no image type", async () => {
    vi.stubGlobal("fetch", vi.fn());
    render(<AddFromSheetForm onAdded={vi.fn()} onCancel={() => {}} />);
    fireEvent.change(screen.getByLabelText("Cast member name"), { target: { value: "Ana" } });
    for (const file of [new File(["g"], "a.gif", { type: "image/gif" }), new File(["p"], "a.png", { type: "" })]) {
      fireEvent.change(screen.getByLabelText("Character sheet"), { target: { files: [file] } });
      expect((await screen.findByRole("alert")).textContent).toMatch(/PNG, JPEG or WebP/);
      expect((screen.getByRole("button", { name: "Add" }) as HTMLButtonElement).disabled).toBe(true);
    }
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it("does not upload a sheet when creating the member fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 400 })));
    render(<AddFromSheetForm onAdded={vi.fn()} onCancel={() => {}} />);
    await fillSheet("Ana", "image/png");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    expect((await screen.findByRole("alert")).textContent).toMatch(/create cast member/i);
    expect(requests().map((call) => call.method)).toEqual(["POST"]);
  });

  it("deletes the new member when the sheet upload fails", async () => {
    const onAdded = vi.fn();
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST") return Response.json({ id: "cast-1", name: "Ana" });
      return new Response("{}", { status: init?.method === "DELETE" ? 500 : 404 });
    }));
    render(<AddFromSheetForm onAdded={onAdded} onCancel={() => {}} />);
    await fillSheet("Ana", "image/png");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));

    expect((await screen.findByRole("alert")).textContent).toMatch(/update cast member/i);
    expect(onAdded).not.toHaveBeenCalled();
    expect(requests().map((call) => `${call.method} ${call.url}`)).toEqual([
      "POST /api/cast",
      "PATCH /api/cast/cast-1",
      "DELETE /api/cast/cast-1",
    ]);
  });
});
