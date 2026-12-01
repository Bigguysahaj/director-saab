import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHARACTER_SHEET_SHOTS } from "@/lib/characterSheet";
import { Audition } from "./Audition";

const GEMINI = "google/gemini-3.1-flash-lite-image";
const FLASH = "bytedance-seed/seedream-5-0-flash";
type Member = { id: string; name: string; photo: string; shots: Record<string, { image: string; cost: number }>; stageColor: null; sheet: string; closeup: string; candidates: string[] };
let sheetBodies: { model?: string }[];
let editBodies: { image: string; prompt: string; model?: string }[];
let patches: Record<string, unknown>[];
let patchResponse: Member | null;

function setup(overrides: Partial<Member> = {}) {
  sheetBodies = [];
  editBodies = [];
  patches = [];
  patchResponse = null;
  const member: Member = { id: "m1", name: "Ana", photo: "/photo.png", shots: {}, stageColor: null, sheet: "", closeup: "", candidates: [], ...overrides };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    if (url === "/api/projects") return json({ projects: [{ id: "p1", name: "P1" }], activeId: "p1" });
    if (url.startsWith("/api/cast?")) return json([member]);
    if (url === "/api/image-models") return json({
      models: [
        { id: GEMINI, label: "Gemini", provider: "Google", tagline: "", maxInputReferences: 3 },
        { id: FLASH, label: "Seedream 5.0 Flash", provider: "ByteDance Seed", tagline: "", maxInputReferences: 14 },
      ],
      default: GEMINI,
    });
    if (url === "/api/character-sheet") {
      sheetBodies.push(JSON.parse(String(init?.body)));
      return json({ error: "stop here" }, 502);
    }
    if (url === "/api/image-edit") {
      editBodies.push(JSON.parse(String(init?.body)));
      return json({ image: "data:image/png;base64,NEW", cost: 0.018, model: FLASH });
    }
    if (url.startsWith("/api/cast/m1") && init?.method === "PATCH") {
      patches.push(JSON.parse(String(init.body)));
      return json(patchResponse ?? member);
    }
    // jsdom's FileReader only reads jsdom Blobs, not the ones Response.blob() makes.
    return { ok: true, blob: async () => new Blob(["P"], { type: "image/png" }) } as Response;
  });
  render(<Audition />);
}

beforeEach(() => { try { localStorage.clear(); } catch {} });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function picker() {
  await screen.findByRole("option", { name: /Seedream 5.0 Flash/ });
  return screen.getByLabelText("Image model") as HTMLSelectElement;
}

describe("Audition image model", () => {
  it("sends the picked model on Generate", async () => {
    setup();
    fireEvent.change(await picker(), { target: { value: FLASH } });
    fireEvent.click(screen.getByRole("button", { name: "Generate character sheet" }));
    await waitFor(() => expect(sheetBodies).toHaveLength(1));
    expect(sheetBodies[0].model).toBe(FLASH);
  });

  it("sends the picked model on Regenerate", async () => {
    setup({ shots: { front: { image: "/front.png", cost: 0.004 } } });
    fireEvent.change(await picker(), { target: { value: FLASH } });
    fireEvent.click(screen.getByRole("button", { name: "Regenerate sheet" }));
    await waitFor(() => expect(sheetBodies).toHaveLength(1));
    expect(sheetBodies[0].model).toBe(FLASH);
  });

  it("defaults to Gemini", async () => {
    setup();
    expect((await picker()).value).toBe(GEMINI);
    fireEvent.click(screen.getByRole("button", { name: "Generate character sheet" }));
    await waitFor(() => expect(sheetBodies).toHaveLength(1));
    expect(sheetBodies[0].model).toBe(GEMINI);
  });

  it("shows the picked model's price as the estimate", async () => {
    setup();
    await picker();
    expect(screen.getByText("est. $0.034")).toBeTruthy();
    fireEvent.change(await picker(), { target: { value: FLASH } });
    expect(screen.getByText("est. $0.018")).toBeTruthy();
  });

  it("opens a shot in a popup with a download link", async () => {
    setup({ shots: { "angle-front": { image: "/front.png", cost: 0.004 } } });
    fireEvent.click(await screen.findByRole("img", { name: "Front" }));
    const dialog = screen.getByRole("dialog", { name: "Front" });
    const link = dialog.querySelector("a[download]") as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("/front.png");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

const SHEET = "/api/cast/m1/file/sheet.png?project=p1";
const CLOSEUP = "/api/cast/m1/file/closeup.png?project=p1";
const CAND = "/api/cast/m1/file/candidate-abc.png?project=p1";

const SAVED: Member = { id: "m1", name: "Ana", photo: "", shots: {}, stageColor: null, sheet: SHEET, closeup: "", candidates: [CAND] };

async function openEdit() {
  setup({ photo: "", sheet: SHEET });
  patchResponse = SAVED;
  fireEvent.click(await screen.findByRole("button", { name: "Edit sheet" }));
  await screen.findAllByRole("option", { name: /Seedream 5.0 Flash/ });
  fireEvent.change(screen.getByLabelText("Edit model"), { target: { value: FLASH } });
  fireEvent.change(screen.getByLabelText("Edit prompt"), { target: { value: "make the jacket red" } });
  fireEvent.click(screen.getByRole("button", { name: "Run edit" }));
  await screen.findByRole("img", { name: "Edited sheet" });
}

describe("Audition supplied sheet", () => {
  it("shows the sheet and close-up with no call to generate", async () => {
    setup({ photo: "", sheet: SHEET, closeup: CLOSEUP });
    fireEvent.click(await screen.findByRole("img", { name: "Ana sheet" }));
    expect(within(screen.getByRole("dialog")).getByRole("link", { name: "Download" }).getAttribute("href")).toBe(SHEET);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("img", { name: "Ana close-up" }));
    expect(within(screen.getByRole("dialog")).getByRole("link", { name: "Download" }).getAttribute("href")).toBe(CLOSEUP);
    expect(screen.queryByRole("button", { name: "Upload photo" })).toBeNull();
    expect(screen.queryByText(/^est\./)).toBeNull();
    expect(screen.queryByRole("button", { name: "Generate character sheet" })).toBeNull();
  });

  it("keeps the photo card for members without a sheet", async () => {
    setup({ photo: "" });
    expect(await screen.findByRole("button", { name: "Upload photo" })).toBeTruthy();
    await picker();
    expect(screen.getByText("est. $0.034")).toBeTruthy();
  });

  it("edits the sheet with one call, saves it as a candidate, and shows old next to new", async () => {
    await openEdit();
    expect(screen.getByText("est. $0.018")).toBeTruthy();
    expect(editBodies).toHaveLength(1);
    expect(editBodies[0]).toMatchObject({ prompt: "make the jacket red", model: FLASH });
    expect(editBodies[0].image).toMatch(/^data:image\/png;base64,/);
    expect(screen.getByRole("img", { name: "Current sheet" }).getAttribute("src")).toBe(SHEET);
    fireEvent.click(screen.getByRole("img", { name: "Edited sheet" }));
    expect(within(screen.getByRole("dialog")).getByRole("link", { name: "Download" }).getAttribute("href")).toBe(CAND);
    expect(patches).toEqual([{ addCandidate: "data:image/png;base64,NEW" }]);
  });

  it("Discard deletes the saved candidate", async () => {
    await openEdit();
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(patches[1]).toEqual({ deleteCandidate: "candidate-abc.png" }));
    expect(screen.queryByRole("img", { name: "Edited sheet" })).toBeNull();
  });

  it("Replace main promotes the saved candidate", async () => {
    await openEdit();
    patchResponse = { ...SAVED, sheet: CAND, candidates: [SHEET] };
    fireEvent.click(screen.getByRole("button", { name: "Replace main" }));
    await waitFor(() => expect(patches[1]).toEqual({ promoteCandidate: "candidate-abc.png" }));
    expect((await screen.findByRole("img", { name: "Ana sheet" })).getAttribute("src")).toBe(CAND);
  });

  it("Keep as candidate just closes the panel; the edit is already saved", async () => {
    await openEdit();
    fireEvent.click(screen.getByRole("button", { name: "Keep as candidate" }));
    expect(screen.queryByRole("img", { name: "Edited sheet" })).toBeNull();
    expect(patches).toEqual([{ addCandidate: "data:image/png;base64,NEW" }]);
    expect(screen.getByRole("img", { name: "Ana candidate 1" })).toBeTruthy();
  });

  it("makes a candidate main or deletes it", async () => {
    setup({ photo: "", sheet: SHEET, candidates: [CAND] });
    fireEvent.click(await screen.findByRole("img", { name: "Ana candidate 1" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "Make main" }));
    await waitFor(() => expect(patches).toEqual([{ promoteCandidate: "candidate-abc.png" }]));
    fireEvent.click(screen.getByRole("button", { name: "Delete candidate" }));
    await waitFor(() => expect(patches).toHaveLength(2));
    expect(patches[1]).toEqual({ deleteCandidate: "candidate-abc.png" });
  });
});

const rosterMember = {
  id: "m1", name: "Ana", photo: "/photo.png", shots: {} as Record<string, { image: string; cost: number; model?: string }>,
  stageColor: null, sheet: "", closeup: "", candidates: [] as string[],
};

describe("Audition character sheet crop", () => {
  it("saves a row-major crop and splits the billed cost across every shot", async () => {
    const draws: { sx: number; sy: number; sw: number; sh: number }[] = [];
    let cell = 0;
    vi.stubGlobal("Image", class {
      width = 90;
      height = 90;
      onload: null | (() => void) = null;
      set src(_value: string) { queueMicrotask(() => this.onload?.()); }
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => ({
      clearRect() {},
      drawImage(_img: unknown, sx: number, sy: number, sw: number, sh: number) {
        draws.push({ sx, sy, sw, sh });
      },
    }) as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(() => `data:image/jpeg;base64,c${cell++}`);

    const patches: { shots?: Record<string, { image: string; cost: number; model?: string }> }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      if (url === "/api/projects") return json({ projects: [{ id: "p1", name: "P1" }], activeId: "p1" });
      if (url.startsWith("/api/cast?")) return json([rosterMember]);
      if (url === "/api/image-models") return json({ models: [{ id: GEMINI, label: "Gemini", provider: "Google", tagline: "", maxInputReferences: 3 }], default: GEMINI });
      if (url === "/photo.png") return { ok: true, blob: async () => new Blob(["P"], { type: "image/png" }) } as Response;
      if (url === "/api/character-sheet") return json({ image: "data:image/jpeg;base64,GRID", cost: 0.01, model: GEMINI });
      if (url.startsWith("/api/cast/m1") && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body));
        patches.push(body);
        return json({ ...rosterMember, shots: body.shots });
      }
      return json({});
    });
    render(<Audition />);
    fireEvent.click(await screen.findByRole("button", { name: "Generate character sheet" }));

    await waitFor(() => expect(patches).toHaveLength(1));
    const shots = patches[0].shots!;
    expect(Object.keys(shots)).toEqual(CHARACTER_SHEET_SHOTS.map((shot) => shot.id));
    expect(draws).toEqual([0, 1, 2].flatMap((row) => [0, 1, 2].map((col) => ({ sx: col * 30, sy: row * 30, sw: 30, sh: 30 }))));
    expect(shots["angle-front"]).toMatchObject({ image: "data:image/jpeg;base64,c0", model: GEMINI });
    expect(shots["expression-neutral"].image).toBe("data:image/jpeg;base64,c4");
    expect(shots["expression-surprised"].image).toBe("data:image/jpeg;base64,c8");
    const costs = Object.values(shots).map((shot) => shot.cost);
    expect(costs.every((cost) => cost === costs[0])).toBe(true);
    expect(costs.reduce((sum, cost) => sum + cost, 0)).toBeCloseTo(0.01);
    expect(await screen.findByText("spent $0.01")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Front" }).getAttribute("src")).toBe("data:image/jpeg;base64,c0");
    expect(screen.getByRole("img", { name: "Surprised" }).getAttribute("src")).toBe("data:image/jpeg;base64,c8");
  });

  it("leaves existing shots in place when the grid image cannot be decoded", async () => {
    vi.stubGlobal("Image", class {
      onerror: null | (() => void) = null;
      set src(_value: string) { queueMicrotask(() => this.onerror?.()); }
    });
    const member = { ...rosterMember, shots: { "angle-front": { image: "/front.png", cost: 0.2 } } };
    const patches: unknown[] = [];
    let sheetCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      if (url === "/api/projects") return json({ projects: [{ id: "p1", name: "P1" }], activeId: "p1" });
      if (url.startsWith("/api/cast?")) return json([member]);
      if (url === "/api/image-models") return json({ models: [{ id: GEMINI, label: "Gemini", provider: "Google", tagline: "", maxInputReferences: 3 }], default: GEMINI });
      if (url === "/photo.png") return { ok: true, blob: async () => new Blob(["P"], { type: "image/png" }) } as Response;
      if (url === "/api/character-sheet") { sheetCalls += 1; return json({ image: "data:image/jpeg;base64,GRID", cost: 0.09, model: GEMINI }); }
      if (init?.method === "PATCH") patches.push(JSON.parse(String(init.body)));
      return json(member);
    });
    render(<Audition />);
    fireEvent.click(await screen.findByRole("button", { name: "Regenerate sheet" }));
    await waitFor(() => {
      expect(sheetCalls).toBe(1);
      expect(screen.queryByRole("button", { name: "Generating…" })).toBeNull();
    });
    expect(patches).toEqual([]);
    expect(screen.getByRole("img", { name: "Front" }).getAttribute("src")).toBe("/front.png");
    expect(screen.getByText("spent $0.20")).toBeTruthy();
  });
});

describe("Audition cast from other projects", () => {
  it("keeps a loaded project when another project's roster fails", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      if (url === "/api/projects") return json({
        projects: [{ id: "p1", name: "P1" }, { id: "p2", name: "Pilot" }, { id: "p3", name: "Broken" }],
        activeId: "p1",
      });
      if (url === "/api/cast?project=p1") return json([]);
      if (url === "/api/cast?project=p2") return json([{ ...rosterMember, id: "m2", name: "Bea", photo: "" }]);
      if (url === "/api/cast?project=p3") return json({ error: "unreadable" }, 500);
      if (url === "/api/image-models") return json({ models: [{ id: GEMINI, label: "Gemini", provider: "Google", tagline: "", maxInputReferences: 3 }], default: GEMINI });
      return json({});
    });
    render(<Audition />);
    const row = await screen.findByTestId("available-cast");
    expect(screen.getAllByTestId("available-cast")).toHaveLength(1);
    expect(row.textContent).toContain("Bea");
    expect(row.textContent).toContain("Pilot");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

