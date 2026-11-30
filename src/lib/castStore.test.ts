// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createMember, readMemberFile, readRoster, toClientMember, updateMember } from "./castStore";
import { listProjects, projectDir } from "./projectStore";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "director-cast-"));
  vi.stubEnv("DIRECTOR_DATA_DIR", root);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe("castStore shot model", () => {
  it("saves and loads a shot's model, and loads old rosters without one", async () => {
    const { activeId } = await listProjects();
    const member = await createMember(activeId, "Ana");
    const model = "bytedance-seed/seedream-5-0-flash";
    await updateMember(activeId, member.id, {
      shots: { front: { image: "data:image/png;base64,eA==", cost: 0.002, model } },
    });
    const [saved] = await readRoster(activeId);
    expect(saved.shots.front.model).toBe(model);
    expect(toClientMember(activeId, saved).shots.front.model).toBe(model);

    const dir = path.join(projectDir(activeId), "cast");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "roster.json"), JSON.stringify([
      { id: "old", name: "Old", photo: null, shots: { front: { file: "front.png", cost: 0.004 } } },
    ]));
    const [old] = await readRoster(activeId);
    expect(toClientMember(activeId, old).shots.front.model).toBeUndefined();
  });
});

const png = (text: string) => `data:image/png;base64,${Buffer.from(text).toString("base64")}`;

describe("castStore candidate sheets", () => {
  async function sheetMember() {
    const { activeId } = await listProjects();
    const member = await createMember(activeId, "Ana");
    await updateMember(activeId, member.id, { sheetDataUrl: png("main") });
    return { projectId: activeId, id: member.id };
  }

  it("adds, promotes and deletes candidates", async () => {
    const { projectId, id } = await sheetMember();
    await updateMember(projectId, id, { addCandidateDataUrl: png("c1") });
    let m = await updateMember(projectId, id, { addCandidateDataUrl: png("c2") });
    expect(m.candidates).toHaveLength(2);
    expect(new Set(m.candidates).size).toBe(2);
    for (const f of m.candidates!) expect((await readMemberFile(projectId, id, f)).length).toBeGreaterThan(0);

    const [first, second] = m.candidates!;
    m = await updateMember(projectId, id, { promoteCandidate: first });
    expect((await readMemberFile(projectId, id, m.sheet!)).toString()).toBe("c1");
    expect(m.candidates).toHaveLength(2);
    const demoted = m.candidates!.find((f) => f !== second)!;
    expect((await readMemberFile(projectId, id, demoted)).toString()).toBe("main");

    m = await updateMember(projectId, id, { deleteCandidate: second });
    expect(m.candidates).toEqual([demoted]);
    await expect(readMemberFile(projectId, id, second)).rejects.toThrow();

    await expect(updateMember(projectId, id, { deleteCandidate: "candidate-missing.png" })).rejects.toThrow();
    await expect(updateMember(projectId, id, { promoteCandidate: "../x" })).rejects.toThrow();
  });

  it("loads old rosters with no candidates and maps candidates to URLs", async () => {
    const { activeId } = await listProjects();
    const dir = path.join(projectDir(activeId), "cast");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "roster.json"), JSON.stringify([
      { id: "old", name: "Old", photo: null, shots: {}, sheet: "sheet.png" },
    ]));
    const [old] = await readRoster(activeId);
    expect(toClientMember(activeId, old).candidates).toEqual([]);

    const { projectId, id } = await sheetMember();
    const m = await updateMember(projectId, id, { addCandidateDataUrl: png("c1") });
    expect(toClientMember(projectId, m).candidates).toEqual([
      expect.stringMatching(new RegExp(`^/api/cast/${id}/file/candidate-[^/]+\\?project=${projectId}$`)),
    ]);
  });

  it("Replace main keeps the old sheet as a candidate", async () => {
    const { projectId, id } = await sheetMember();
    const m = await updateMember(projectId, id, { sheetDataUrl: png("new") });
    expect((await readMemberFile(projectId, id, m.sheet!)).toString()).toBe("new");
    expect(m.candidates).toHaveLength(1);
    expect((await readMemberFile(projectId, id, m.candidates![0])).toString()).toBe("main");
  });

  it("will not delete or promote the main sheet as a candidate", async () => {
    const { projectId, id } = await sheetMember();
    const sheet = (await readRoster(projectId)).find((m) => m.id === id)!.sheet!;
    await expect(updateMember(projectId, id, { deleteCandidate: sheet })).rejects.toThrow(/not found/);
    await expect(updateMember(projectId, id, { promoteCandidate: sheet })).rejects.toThrow(/not found/);
    expect((await readMemberFile(projectId, id, sheet)).toString()).toBe("main");
    expect((await readRoster(projectId)).find((m) => m.id === id)!.candidates ?? []).toEqual([]);
  });
});

const jpeg = (text: string) => `data:image/jpeg;base64,${Buffer.from(text).toString("base64")}`;

describe("cast image files", () => {
  it("replaces a close-up in place and leaves the sheet, candidates, and a sibling alone", async () => {
    const { activeId } = await listProjects();
    const ana = await createMember(activeId, "Ana");
    const ben = await createMember(activeId, "Ben");
    await updateMember(activeId, ana.id, { sheetDataUrl: png("sheet"), closeupDataUrl: png("face"), addCandidateDataUrl: png("cand") });
    await updateMember(activeId, ben.id, { closeupDataUrl: png("ben-face") });

    const updated = await updateMember(activeId, ana.id, { closeupDataUrl: jpeg("face-2") });
    expect(updated.closeup).toBe("closeup.jpg");
    expect(updated.sheet).toBe("sheet.png");
    expect(updated.candidates).toHaveLength(1);
    expect((await readMemberFile(activeId, ana.id, "closeup.jpg")).toString()).toBe("face-2");
    await expect(readMemberFile(activeId, ana.id, "closeup.png")).rejects.toThrow();
    expect((await readMemberFile(activeId, ana.id, updated.sheet!)).toString()).toBe("sheet");
    expect((await readMemberFile(activeId, ana.id, updated.candidates![0])).toString()).toBe("cand");
    expect((await readMemberFile(activeId, ben.id, "closeup.png")).toString()).toBe("ben-face");

    await expect(updateMember(activeId, ana.id, { closeupDataUrl: "https://example.com/face.jpg" })).rejects.toThrow(/data URL/);
    const after = (await readRoster(activeId)).find((m) => m.id === ana.id)!;
    expect(after.closeup).toBe("closeup.jpg");
    expect(after.sheet).toBe("sheet.png");
    expect(after.candidates).toEqual(updated.candidates);
    expect((await readMemberFile(activeId, ana.id, "closeup.jpg")).toString()).toBe("face-2");
  });

  it("a new photo drops generated shots and keeps the supplied sheet, close-up, and candidates", async () => {
    const { activeId } = await listProjects();
    const member = await createMember(activeId, "Ana");
    await updateMember(activeId, member.id, {
      photoDataUrl: png("photo"),
      sheetDataUrl: png("sheet"),
      closeupDataUrl: png("face"),
      addCandidateDataUrl: png("cand"),
      shots: { front: { image: png("shot"), cost: 0.01, model: "m" } },
    });

    const updated = await updateMember(activeId, member.id, { photoDataUrl: jpeg("photo-2") });
    expect(updated.photo).toBe("photo.jpg");
    expect(updated.shots).toEqual({});
    expect((await readMemberFile(activeId, member.id, "photo.jpg")).toString()).toBe("photo-2");
    await expect(readMemberFile(activeId, member.id, "photo.png")).rejects.toThrow();
    await expect(readMemberFile(activeId, member.id, "front.png")).rejects.toThrow();
    expect((await readMemberFile(activeId, member.id, updated.sheet!)).toString()).toBe("sheet");
    expect((await readMemberFile(activeId, member.id, updated.closeup!)).toString()).toBe("face");
    expect((await readMemberFile(activeId, member.id, updated.candidates![0])).toString()).toBe("cand");
  });

  it("a failed shot upload leaves the existing shot on the roster", async () => {
    const { activeId } = await listProjects();
    const member = await createMember(activeId, "Ana");
    await updateMember(activeId, member.id, { shots: { front: { image: png("shot"), cost: 1, model: "m" } } });
    await expect(updateMember(activeId, member.id, { shots: { front: { image: "https://example.com/a.png", cost: 2 } } })).rejects.toThrow(/data URL/);
    const saved = (await readRoster(activeId)).find((m) => m.id === member.id)!;
    expect(saved.shots.front).toMatchObject({ file: "front.png", cost: 1, model: "m" });
    expect((await readMemberFile(activeId, member.id, "front.png")).toString()).toBe("shot");
  });
});

