// @vitest-environment node
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("aws4fetch", async () => ({ AwsClient: (await import("./testR2")).AwsClient }));

import { createMember, deleteMember, readMemberFile, readRoster, toClientMember, transferMember, updateMember } from "./castStore";
import { deleteProject, listProjects, projectDir } from "./projectStore";
import { bucket, keysOf, mediaOnDisk, R2_PUBLIC, useR2 } from "./testR2";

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

describe("castStore shot files", () => {
  it("new shots remove old shot files they replace", async () => {
    const { activeId } = await listProjects();
    const member = await createMember(activeId, "Ana");
    const jpeg = `data:image/jpeg;base64,${Buffer.from("new").toString("base64")}`;
    await updateMember(activeId, member.id, {
      shots: { a: { image: png("a"), cost: 0 }, b: { image: png("b"), cost: 0 } },
    });
    await updateMember(activeId, member.id, { shots: { a: { image: jpeg, cost: 0 } } });
    expect(await readdir(path.join(projectDir(activeId), "cast", member.id))).toEqual(["a.jpg"]);
    expect((await readMemberFile(activeId, member.id, "a.jpg")).toString()).toBe("new");
  });
});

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
});

describe("castStore with R2 set", () => {
  async function member() {
    const { activeId } = await listProjects();
    return { projectId: activeId, id: (await createMember(activeId, "Ana")).id };
  }

  it("a new photo goes to R2 and not to disk", async () => {
    useR2();
    const { projectId, id } = await member();
    await updateMember(projectId, id, { photoDataUrl: png("face") });

    const [key] = keysOf("PUT");
    expect(keysOf("PUT")).toHaveLength(1);
    expect(key.startsWith(`${projectId}/cast/${id}/`)).toBe(true);
    const [saved] = await readRoster(projectId);
    expect(saved.photo).toBe(key);
    expect(toClientMember(projectId, saved).photo).toBe(`${R2_PUBLIC}/${key}`);
    expect(await mediaOnDisk(root)).toEqual([]);
  });

  it("replacing, promoting and deleting images leaves only the ones in use", async () => {
    useR2();
    const { projectId, id } = await member();
    await updateMember(projectId, id, { photoDataUrl: png("p1"), sheetDataUrl: png("s1") });
    await updateMember(projectId, id, { photoDataUrl: png("p2"), sheetDataUrl: png("s2") });
    expect([...bucket.values()].sort()).toEqual(["p2", "s1", "s2"]); // s1 is kept as a candidate

    // The page names a candidate by the last part of its URL.
    const before = toClientMember(projectId, (await readRoster(projectId))[0]);
    const m = await updateMember(projectId, id, { promoteCandidate: before.candidates[0].split("/").pop() });
    expect(bucket.get(m.sheet!)).toBe("s1");
    await updateMember(projectId, id, { deleteCandidate: m.candidates![0].split("/").pop() });
    expect([...bucket.values()].sort()).toEqual(["p2", "s1"]);
  });

  it("copies a member's images to another project, and deleting one copy keeps the other", async () => {
    useR2();
    const { projectId, id } = await member();
    await updateMember(projectId, id, { photoDataUrl: png("face") });
    const { createProject } = await import("./projectStore");
    const other = await createProject("Other");
    const copy = await transferMember(projectId, id, other.id, "copy");
    expect(copy.photo!.startsWith(`${other.id}/cast/${copy.id}/`)).toBe(true);

    await deleteMember(projectId, id);
    expect([...bucket]).toEqual([[copy.photo, "face"]]);
    await deleteProject(other.id);
    expect(bucket.size).toBe(0);
  });
});
