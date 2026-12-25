// @vitest-environment node
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createMember, deleteMember, readMemberFile, readRoster, updateMember } from "./castStore";
import { listProjects, projectDir } from "./projectStore";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "director-cast-guards-"));
  vi.stubEnv("DIRECTOR_DATA_DIR", root);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

const image = (mime: string, text: string) => `data:${mime};base64,${Buffer.from(text).toString("base64")}`;
const png = (text: string) => image("image/png", text);
const jpeg = (text: string) => image("image/jpeg", text);
const NOT_DATA = "https://example.com/a.png";

async function addMember(name = "Ana") {
  const { activeId } = await listProjects();
  const { id } = await createMember(activeId, name);
  return {
    projectId: activeId,
    id,
    update: (patch: Parameters<typeof updateMember>[2]) => updateMember(activeId, id, patch),
    read: async (file: string) => (await readMemberFile(activeId, id, file)).toString(),
    saved: async () => (await readRoster(activeId)).find((m) => m.id === id)!,
  };
}

// What a save, a failed save or a delete must leave alone.
describe("castStore guards", () => {
  it("does not replace an unreadable roster with a new member", async () => {
    const { activeId } = await listProjects();
    const file = path.join(projectDir(activeId), "cast", "roster.json");
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, "{");
    await expect(createMember(activeId, "Ana")).rejects.toThrow(SyntaxError);
    expect(await readFile(file, "utf8")).toBe("{");
  });

  it("refuses a shot id that would write outside the member's folder", async () => {
    const ana = await addMember();
    const before = await ana.saved();
    for (const shotId of ["../escape", "a/b", "..", ".hidden"]) {
      await expect(ana.update({ shots: { [shotId]: { image: png("shot"), cost: 1 } } }), shotId).rejects.toThrow(/invalid/i);
    }
    expect(await ana.saved()).toEqual(before);
    const written = await readdir(path.join(projectDir(ana.projectId), "cast"), { recursive: true });
    expect(written.filter((name) => name.endsWith(".png"))).toEqual([]);
  });

  it("a failed shot upload keeps the shot already paid for", async () => {
    const ana = await addMember();
    await ana.update({ shots: { front: { image: png("shot"), cost: 1, model: "m" } } });
    await expect(ana.update({ shots: { front: { image: NOT_DATA, cost: 2 } } })).rejects.toThrow(/data URL/);
    const { shots } = await ana.saved();
    expect(shots.front).toMatchObject({ cost: 1, model: "m" });
    expect(await ana.read(shots.front.file)).toBe("shot");
  });

  it("a new photo keeps the supplied sheet, close-up and candidates", async () => {
    const ana = await addMember();
    await ana.update({ photoDataUrl: png("photo"), sheetDataUrl: png("sheet"), closeupDataUrl: png("face"), addCandidateDataUrl: png("cand") });
    await ana.update({ photoDataUrl: jpeg("photo-2") });
    const saved = await ana.saved();
    expect(await ana.read(saved.photo!)).toBe("photo-2");
    expect(await ana.read(saved.sheet!)).toBe("sheet");
    expect(await ana.read(saved.closeup!)).toBe("face");
    expect(await ana.read(saved.candidates![0])).toBe("cand");
  });

  it("replaces a close-up without touching the sheet, and keeps it when the next upload fails", async () => {
    const ana = await addMember();
    await ana.update({ sheetDataUrl: png("sheet"), closeupDataUrl: png("face") });
    await ana.update({ closeupDataUrl: jpeg("face-2") });
    await expect(ana.update({ closeupDataUrl: NOT_DATA })).rejects.toThrow(/data URL/);
    const saved = await ana.saved();
    expect(await ana.read(saved.closeup!)).toBe("face-2");
    expect(await ana.read(saved.sheet!)).toBe("sheet");
    expect(saved.candidates ?? []).toEqual([]);
  });

  it("will not delete or promote the main sheet as if it were a candidate", async () => {
    const ana = await addMember();
    const { sheet } = await ana.update({ sheetDataUrl: png("main") });
    await expect(ana.update({ deleteCandidate: sheet! })).rejects.toThrow(/not found/);
    await expect(ana.update({ promoteCandidate: sheet! })).rejects.toThrow(/not found/);
    expect(await ana.saved()).toMatchObject({ sheet });
    expect(await ana.read(sheet!)).toBe("main");
  });

  it("promotes a candidate when there is no main sheet, leaving no empty slot", async () => {
    const ana = await addMember();
    const { candidates } = await ana.update({ addCandidateDataUrl: png("only") });
    const promoted = await ana.update({ promoteCandidate: candidates![0] });
    expect(await ana.read(promoted.sheet!)).toBe("only");
    expect(promoted.candidates).toEqual([]);
  });

  it("deleting an unknown or path-like id removes nothing", async () => {
    const ana = await addMember();
    const { photo } = await ana.update({ photoDataUrl: png("photo") });
    await deleteMember(ana.projectId, "cast-missing");
    for (const id of ["..", ".", "../cast"]) await expect(deleteMember(ana.projectId, id), id).rejects.toThrow(/invalid/i);
    expect((await readRoster(ana.projectId)).map((m) => m.id)).toEqual([ana.id]);
    expect(await ana.read(photo!)).toBe("photo");
  });
});
