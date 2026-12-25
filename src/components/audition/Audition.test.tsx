import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHARACTER_SHEET_SHOTS } from "@/lib/characterSheet";
import { Audition } from "./Audition";

const GEMINI = "google/gemini-3.1-flash-lite-image";
const FLASH = "bytedance-seed/seedream-5-0-flash";
type Member = { id: string; name: string; photo: string; shots: Record<string, { image: string; cost: number }>; stageColor: null; sheet: string; closeup: string; candidates: string[] };
let sheetResponse: { body: unknown; status: number };
let sheetBodies: { model?: string }[];
let editBodies: { image: string; prompt: string; model?: string }[];
let patches: Record<string, unknown>[];
let patchResponse: Member | null;
let patchStatus: number;

function setup(overrides: Partial<Member> = {}) {
  sheetResponse = { body: { error: "stop here" }, status: 502 };
  sheetBodies = [];
  editBodies = [];
  patches = [];
  patchResponse = null;
  patchStatus = 200;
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
      return json(sheetResponse.body, sheetResponse.status);
    }
    if (url === "/api/image-edit") {
      editBodies.push(JSON.parse(String(init?.body)));
      return json({ image: "data:image/png;base64,NEW", cost: 0.018, model: FLASH });
    }
    if (url.startsWith("/api/cast/m1") && init?.method === "PATCH") {
      patches.push(JSON.parse(String(init.body)));
      return json(patchResponse ?? member, patchStatus);
    }
    // jsdom's FileReader only reads jsdom Blobs, not the ones Response.blob() makes.
    return { ok: true, blob: async () => new Blob(["P"], { type: "image/png" }) } as Response;
  });
  render(<Audition />);
}

beforeEach(() => { try { localStorage.clear(); } catch {} });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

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

describe("Audition sheet errors", () => {
  const generate = () => screen.getByRole("button", { name: "Generate character sheet" }) as HTMLButtonElement;

  it("shows the error when generating the sheet fails", async () => {
    setup();
    await picker();
    fireEvent.click(generate());
    expect((await screen.findByRole("alert")).textContent).toBe("stop here");
    await waitFor(() => expect(generate().disabled).toBe(false));
  });

  it("clears the sheet error on the next try", async () => {
    setup();
    await picker();
    fireEvent.click(generate());
    await screen.findByRole("alert");
    await waitFor(() => expect(generate().disabled).toBe(false));
    sheetResponse = { body: { image: "data:image/png;base64,GRID", cost: 0.03 }, status: 200 };
    fireEvent.click(generate());
    await waitFor(() => expect(sheetBodies).toHaveLength(2));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("Audition generated grid", () => {
  /** Stands in for the browser decoding the grid, which jsdom can't do. */
  function stubImage(event: "onload" | "onerror") {
    vi.stubGlobal("Image", class {
      width = 90;
      height = 90;
      onload?: () => void;
      onerror?: () => void;
      set src(_: string) { queueMicrotask(() => this[event]?.()); }
    });
  }

  it("cuts the grid into shots row by row and splits the billed cost across them", async () => {
    stubImage("onload");
    let corner = "";
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      clearRect() {},
      drawImage: (_: unknown, x: number, y: number, w: number, h: number) => { corner = `${x},${y},${w},${h}`; },
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(() => `data:image/jpeg;base64,${corner}`);
    setup();
    sheetResponse = { body: { image: "data:image/png;base64,GRID", cost: 0.09, model: GEMINI }, status: 200 };
    fireEvent.click(await screen.findByRole("button", { name: "Generate character sheet" }));

    await waitFor(() => expect(patches).toHaveLength(1));
    const shots = patches[0].shots as Record<string, { image: string; cost: number; model: string }>;
    expect(Object.keys(shots)).toEqual(CHARACTER_SHEET_SHOTS.map((s) => s.id));
    expect(Object.values(shots).map((s) => s.image.split("base64,")[1])).toEqual([
      "0,0,30,30", "30,0,30,30", "60,0,30,30",
      "0,30,30,30", "30,30,30,30", "60,30,30,30",
      "0,60,30,30", "30,60,30,30", "60,60,30,30",
    ]);
    expect(Object.values(shots).reduce((sum, s) => sum + s.cost, 0)).toBeCloseTo(0.09);
    expect(shots["angle-front"].model).toBe(GEMINI);
  });

  it("keeps the old shots and shows an error when the new grid can't be read", async () => {
    stubImage("onerror");
    setup({ shots: { "angle-front": { image: "/front.png", cost: 0.2 } } });
    sheetResponse = { body: { image: "data:image/png;base64,GRID", cost: 0.09, model: GEMINI }, status: 200 };
    fireEvent.click(await screen.findByRole("button", { name: "Regenerate sheet" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/grid image/);
    expect(patches).toEqual([]);
    expect(screen.getByRole("img", { name: "Front" }).getAttribute("src")).toBe("/front.png");
  });
});

describe("Audition cast from other projects", () => {
  it("still lists one project's cast when another's fails to load", async () => {
    const bea = { id: "m2", name: "Bea", photo: "", shots: {}, stageColor: null, sheet: "", closeup: "", candidates: [] };
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/projects") return Response.json({ projects: [{ id: "p1", name: "P1" }, { id: "p2", name: "Pilot" }, { id: "p3", name: "Broken" }], activeId: "p1" });
      if (url === "/api/cast?project=p1") return Response.json([]);
      if (url === "/api/cast?project=p2") return Response.json([bea]);
      if (url === "/api/cast?project=p3") return Response.json({ error: "unreadable" }, { status: 500 });
      return Response.json({ models: [], default: GEMINI });
    });
    render(<Audition />);
    const row = await screen.findByTestId("available-cast");
    expect(row.textContent).toContain("Bea");
    expect(row.textContent).toContain("Pilot");
    expect(screen.queryByRole("alert")).toBeNull();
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

describe("Audition rename", () => {
  const nameInput = async () => (await screen.findByDisplayValue("Ana")) as HTMLInputElement;
  const typeBob = (input: HTMLInputElement) => {
    input.focus();
    for (const value of ["B", "Bo", "Bob"]) fireEvent.change(input, { target: { value } });
  };
  const renamed: Member = { id: "m1", name: "Bob", photo: "/photo.png", shots: {}, stageColor: null, sheet: "", closeup: "", candidates: [] };

  it("typing a new name sends no save until the field loses focus", async () => {
    setup();
    patchResponse = renamed;
    const input = await nameInput();
    typeBob(input);
    expect(input.value).toBe("Bob");
    expect(patches).toEqual([]);
    fireEvent.blur(input);
    await waitFor(() => expect(patches).toEqual([{ name: "Bob" }]));
    expect(input.value).toBe("Bob");
  });

  it("leaving the name unchanged sends no save", async () => {
    setup();
    const input = await nameInput();
    fireEvent.focus(input);
    fireEvent.blur(input);
    await new Promise((r) => setTimeout(r, 20));
    expect(patches).toEqual([]);
  });

  it("shows an error when the rename fails", async () => {
    setup();
    patchStatus = 404;
    const input = await nameInput();
    typeBob(input);
    fireEvent.blur(input);
    expect(await screen.findByRole("alert")).toBeTruthy();
  });

  it("Enter saves the name once", async () => {
    setup();
    patchResponse = renamed;
    const input = await nameInput();
    typeBob(input);
    fireEvent.keyDown(input, { key: "Enter" });
    await new Promise((r) => setTimeout(r, 20));
    expect(patches).toEqual([{ name: "Bob" }]);
    expect(document.activeElement).not.toBe(input);
  });
});
