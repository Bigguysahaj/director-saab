// @vitest-environment node
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("aws4fetch", async () => ({ AwsClient: (await import("./testR2")).AwsClient }));

import { CastMemberNotFoundError, createMember, deleteMember, readMemberFile, readRoster, toClientMember, transferMember, updateMember } from "./castStore";
import { deleteProject, listProjects, projectDir } from "./projectStore";
import { AwsClient, bucket, keysOf, mediaOnDisk, R2_PUBLIC, useR2 } from "./testR2";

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

  it("keeps shots and color when renaming, and a later shot update replaces the map", async () => {
    const { activeId } = await listProjects();
    const member = await createMember(activeId, "Ana");
    const image = (text: string) => `data:image/png;base64,${Buffer.from(text).toString("base64")}`;
    await updateMember(activeId, member.id, {
      stageColor: "#c65d3b",
      shots: {
        front: { image: image("front"), cost: 0.01 },
        side: { image: image("side"), cost: 0.02 },
      },
    });

    const renamed = await updateMember(activeId, member.id, { name: "Ananya" });
    expect(renamed.name).toBe("Ananya");
    expect(renamed.stageColor).toBe("#c65d3b");
    expect((await readMemberFile(activeId, member.id, renamed.shots.front.file)).toString()).toBe("front");

    const cleared = await updateMember(activeId, member.id, { stageColor: null });
    expect(cleared.stageColor).toBeNull();
    expect(cleared.shots.front.file).toBe(renamed.shots.front.file);

    const replaced = await updateMember(activeId, member.id, {
      shots: { close: { image: image("close"), cost: 0.03, model: "bytedance-seed/seedream-5-0-flash" } },
    });
    expect(Object.keys(replaced.shots)).toEqual(["close"]);
    expect((await readMemberFile(activeId, member.id, replaced.shots.close.file)).toString()).toBe("close");
    const [saved] = await readRoster(activeId);
    expect(Object.keys(saved.shots)).toEqual(["close"]);
    expect(toClientMember(activeId, saved).shots.close).toMatchObject({ cost: 0.03, model: "bytedance-seed/seedream-5-0-flash" });
  });
});

describe("castStore changes made together", () => {
  it("a rename and a stage colour change made together both survive", async () => {
    const { activeId } = await listProjects();
    const member = await createMember(activeId, "Ana");
    await Promise.all([
      updateMember(activeId, member.id, { name: "Gini" }),
      updateMember(activeId, member.id, { stageColor: "#ff0000" }),
    ]);
    expect(await readRoster(activeId)).toMatchObject([{ name: "Gini", stageColor: "#ff0000" }]);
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

  it("two sheet candidates added together are both kept", async () => {
    const { projectId, id } = await sheetMember();
    await Promise.all(["c1", "c2"].map((c) => updateMember(projectId, id, { addCandidateDataUrl: png(c) })));
    const [saved] = await readRoster(projectId);
    const contents = await Promise.all(saved.candidates!.map(async (f) => (await readMemberFile(projectId, id, f)).toString()));
    expect(contents.sort()).toEqual(["c1", "c2"]);
  });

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

  it("keeps the previous sheet when a jpeg replacement fails, and drops the old file when it succeeds", async () => {
    const { projectId, id } = await sheetMember();
    const before = (await readRoster(projectId)).find((m) => m.id === id)!;
    await expect(updateMember(projectId, id, { sheetDataUrl: "https://example.com/sheet.jpg" })).rejects.toThrow(/data URL/);
    const afterFail = (await readRoster(projectId)).find((m) => m.id === id)!;
    expect(afterFail.sheet).toBe(before.sheet);
    expect(afterFail.candidates ?? []).toEqual([]);
    expect((await readMemberFile(projectId, id, before.sheet!)).toString()).toBe("main");

    const jpeg = `data:image/jpeg;base64,${Buffer.from("new-sheet").toString("base64")}`;
    const replaced = await updateMember(projectId, id, { sheetDataUrl: jpeg });
    expect(replaced.sheet).toBe("sheet.jpg");
    expect((await readMemberFile(projectId, id, "sheet.jpg")).toString()).toBe("new-sheet");
    await expect(readMemberFile(projectId, id, "sheet.png")).rejects.toThrow();
    expect(replaced.candidates).toHaveLength(1);
    expect((await readMemberFile(projectId, id, replaced.candidates![0])).toString()).toBe("main");
  });
});

describe("castStore with R2 set", () => {
  let release = () => {};
  // Also here, so a test that fails or times out never leaves an upload stuck.
  afterEach(() => release());

  /** Holds every upload (or other R2 `method`) until release(); resolves once `count` have started. */
  function holdUploads(count: number, method = "PUT"): Promise<void> {
    const realFetch = AwsClient.prototype.fetch;
    const { promise: released, resolve } = Promise.withResolvers<void>();
    const { promise: started, resolve: allStarted } = Promise.withResolvers<void>();
    const spy = vi.spyOn(AwsClient.prototype, "fetch").mockImplementation(async function (this: AwsClient, url, init) {
      if (init?.method === method) {
        if (--count === 0) allStarted();
        await released;
      }
      return realFetch.call(this, url, init);
    });
    release = () => {
      spy.mockRestore();
      resolve();
    };
    return started;
  }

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

  it("a rename made while a photo uploads is kept, and so is the photo", async () => {
    useR2();
    const { projectId, id } = await member();
    const started = holdUploads(1);
    const upload = updateMember(projectId, id, { photoDataUrl: png("face") });
    await started;
    await updateMember(projectId, id, { name: "Bea" });
    release();
    await upload;

    const [saved] = await readRoster(projectId);
    expect(saved.name).toBe("Bea");
    expect(bucket.get(saved.photo!)).toBe("face");
  });

  it("a sheet and a closeup uploaded at once are both kept", async () => {
    useR2();
    const { projectId, id } = await member();
    const started = holdUploads(2);
    const uploads = Promise.all([
      updateMember(projectId, id, { sheetDataUrl: png("sheet") }),
      updateMember(projectId, id, { closeupDataUrl: png("closeup") }),
    ]);
    await started;
    release();
    await uploads;

    const [saved] = await readRoster(projectId);
    expect([saved.sheet, saved.closeup].map((key) => key && bucket.get(key))).toEqual(["sheet", "closeup"]);
    expect(bucket.size).toBe(2);
  });

  it("a member deleted while its photo uploads stays deleted and leaves no image in R2", async () => {
    useR2();
    const { projectId, id } = await member();
    const started = holdUploads(1);
    const upload = updateMember(projectId, id, { photoDataUrl: png("face") });
    await started;
    await deleteMember(projectId, id);
    release();

    await expect(upload).rejects.toThrow(CastMemberNotFoundError);
    expect(await readRoster(projectId)).toEqual([]);
    expect([...bucket]).toEqual([]);
  });

  it.each(["copy", "delete"] as const)("a member added during a slow %s is kept", async (action) => {
    useR2();
    const { projectId, id } = await member();
    await updateMember(projectId, id, { photoDataUrl: png("face") });
    const { createProject } = await import("./projectStore");
    const roster = action === "copy" ? (await createProject("Other")).id : projectId;
    const started = holdUploads(1, action === "copy" ? "PUT" : "DELETE");
    const slow = action === "copy" ? transferMember(projectId, id, roster, "copy") : deleteMember(projectId, id);
    await started;
    const added = createMember(roster, "Bea");
    // It may wait for the slow change; give it time to finish if it doesn't.
    await Promise.race([added, new Promise((resolve) => setTimeout(resolve, 50))]);
    release();
    await Promise.all([slow, added]);

    expect((await readRoster(roster)).map((m) => m.name)).toEqual(action === "copy" ? ["Ana", "Bea"] : ["Bea"]);
  });

  it("moves in opposite directions at once both finish", async () => {
    useR2();
    const { projectId, id } = await member();
    const { createProject } = await import("./projectStore");
    const other = (await createProject("Other")).id;
    const bea = await createMember(other, "Bea");
    await Promise.all([transferMember(projectId, id, other, "move"), transferMember(other, bea.id, projectId, "move")]);

    expect((await readRoster(projectId)).map((m) => m.name)).toEqual(["Bea"]);
    expect((await readRoster(other)).map((m) => m.name)).toEqual(["Ana"]);
  });
});

describe("castStore photo replacement", () => {
  const jpg = (text: string) => `data:image/jpeg;base64,${Buffer.from(text).toString("base64")}`;

  it("drops shots from the old photo, and a new extension removes the old file", async () => {
    const { activeId } = await listProjects();
    const member = await createMember(activeId, "Ana");
    const first = await updateMember(activeId, member.id, {
      photoDataUrl: png("face-v1"),
      shots: { front: { image: png("shot"), cost: 0.2, model: "m" } },
    });
    expect((await readMemberFile(activeId, member.id, first.shots.front.file)).toString()).toBe("shot");

    const replaced = await updateMember(activeId, member.id, { photoDataUrl: png("face-v2") });
    expect(replaced.photo).toBe("photo.png");
    expect(replaced.shots).toEqual({});
    expect((await readMemberFile(activeId, member.id, "photo.png")).toString()).toBe("face-v2");
    await expect(readMemberFile(activeId, member.id, "front.png")).rejects.toThrow();

    const jpeg = await updateMember(activeId, member.id, { photoDataUrl: jpg("face-v3") });
    expect(jpeg.photo).toBe("photo.jpg");
    expect((await readMemberFile(activeId, member.id, "photo.jpg")).toString()).toBe("face-v3");
    await expect(readMemberFile(activeId, member.id, "photo.png")).rejects.toThrow();
  });

  it("rejects a photo that is not a data URL and leaves the shots on disk", async () => {
    const { activeId } = await listProjects();
    const member = await createMember(activeId, "Ana");
    await updateMember(activeId, member.id, {
      photoDataUrl: png("face"),
      shots: { front: { image: png("shot"), cost: 0.2 } },
    });

    await expect(updateMember(activeId, member.id, { photoDataUrl: "https://example.com/a.png" })).rejects.toThrow(/data URL/i);

    const [saved] = await readRoster(activeId);
    expect(saved.photo).toBe("photo.png");
    expect((await readMemberFile(activeId, member.id, saved.shots.front.file)).toString()).toBe("shot");
  });
});

describe("castStore delete", () => {
  it("removes one member's files and leaves the rest of the cast", async () => {
    const { activeId } = await listProjects();
    const ana = await createMember(activeId, "Ana");
    const ben = await createMember(activeId, "Ben");
    await updateMember(activeId, ana.id, { photoDataUrl: png("ana") });
    const benSaved = await updateMember(activeId, ben.id, { photoDataUrl: png("ben") });

    await deleteMember(activeId, ana.id);

    expect((await readRoster(activeId)).map((m) => m.id)).toEqual([ben.id]);
    expect((await readMemberFile(activeId, ben.id, benSaved.photo!)).toString()).toBe("ben");
    await expect(readMemberFile(activeId, ana.id, "photo.png")).rejects.toThrow();
  });
});
