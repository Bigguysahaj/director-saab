// @vitest-environment node
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("aws4fetch", async () => ({ AwsClient: (await import("./testR2")).AwsClient }));

import { listScreenTests, readScreenTestFile, saveScreenTest, toClientScreenTest } from "./screenTestStore";
import { keysOf, mediaOnDisk, R2_PUBLIC, useR2 } from "./testR2";

let root: string;
const png = (t: string) => `data:image/png;base64,${Buffer.from(t).toString("base64")}`;
const jpg = (t: string) => `data:image/jpeg;base64,${Buffer.from(t).toString("base64")}`;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "director-screen-test-"));
  vi.stubEnv("DIRECTOR_DATA_DIR", root);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe("screenTestStore history", () => {
  it("keeps every result, newest first, with its prompt, model, inputs and cost", async () => {
    await saveScreenTest("default", png("one"), 0.034, { prompt: "make it night", model: "a/model", inputs: { kind: "edit", cast: [], image: true } });
    await saveScreenTest("default", jpg("two"), 0.018, { prompt: "Ana and Ben", model: "b/model", inputs: { kind: "cast", cast: ["Ana", "Ben"], image: false } });
    const list = await listScreenTests("default");
    expect(list.map((e) => e.prompt)).toEqual(["Ana and Ben", "make it night"]);
    expect(list[0]).toMatchObject({ model: "b/model", cost: 0.018, inputs: { kind: "cast", cast: ["Ana", "Ben"], image: false } });
    expect(list[0].file).not.toBe(list[1].file);
    expect((await readScreenTestFile("default", list[0].file)).toString()).toBe("two");
    expect((await readScreenTestFile("default", list[1].file)).toString()).toBe("one");
    expect(toClientScreenTest("default", list[0]).image).toBe(`/api/screen-test/file/${list[0].file}?project=default`);
  });

  it("shows an old single latest result as a history entry", async () => {
    const dir = path.join(root, "screen-test");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "latest.png"), "old");
    await writeFile(path.join(dir, "latest.json"), JSON.stringify({ file: "latest.png", cost: 0.034, createdAt: 1 }));
    await saveScreenTest("default", png("new"), 0.018, { prompt: "p", model: "m", inputs: { kind: "edit", cast: [], image: true } });
    const list = await listScreenTests("default");
    expect(list).toHaveLength(2);
    expect(list[0].prompt).toBe("p");
    expect(list[1]).toMatchObject({ file: "latest.png", prompt: "", inputs: { kind: "stage" } });
    expect((await readScreenTestFile("default", "latest.png")).toString()).toBe("old");
  });

  it("does not replace an unreadable history when saving a new result", async () => {
    const file = path.join(root, "screen-test", "history.json");
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, "{");
    await expect(saveScreenTest("default", png("new"), 0.01, { prompt: "p", model: "m", inputs: { kind: "edit", cast: [], image: true } })).rejects.toThrow(SyntaxError);
    await expect(listScreenTests("default")).rejects.toThrow(SyntaxError);
    expect(await readFile(file, "utf8")).toBe("{");
  });

  it("two screen tests saved together are both kept", async () => {
    const meta = { model: "m", inputs: { kind: "edit" as const, cast: [], image: true } };
    await Promise.all(["one", "two"].map((prompt) => saveScreenTest("film-a", png(prompt), 0.01, { ...meta, prompt })));
    expect((await listScreenTests("film-a")).map((e) => e.prompt).sort()).toEqual(["one", "two"]);
  });

  it("lists only the active project's screen tests", async () => {
    const meta = { model: "m", inputs: { kind: "edit" as const, cast: [], image: true } };
    const a = await saveScreenTest("film-a", png("a"), 0.01, { ...meta, prompt: "for A" });
    await saveScreenTest("film-b", png("b"), 0.01, { ...meta, prompt: "for B" });
    expect((await listScreenTests("film-a")).map((e) => e.prompt)).toEqual(["for A"]);
    expect((await listScreenTests("film-b")).map((e) => e.prompt)).toEqual(["for B"]);
    expect((await readScreenTestFile("film-a", a.file)).toString()).toBe("a");
    await expect(readScreenTestFile("film-b", a.file)).rejects.toThrow();
  });

  it("old global history shows in the default project", async () => {
    const dir = path.join(root, "screen-test");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "st-old.png"), "old");
    const entry = { id: "st-old", file: "st-old.png", prompt: "old", model: "m", cost: 0.01, createdAt: 1, inputs: { kind: "edit", cast: [], image: true } };
    await writeFile(path.join(dir, "history.json"), JSON.stringify([entry]));
    expect(await listScreenTests("default")).toEqual([entry]);
    expect(await listScreenTests("film-a")).toEqual([]);
    expect((await readScreenTestFile("default", "st-old.png")).toString()).toBe("old");
  });
});

describe("screenTestStore with R2 set", () => {
  it("a screen test image goes to R2", async () => {
    useR2();
    const saved = await saveScreenTest("film-a", png("shot"), 0.01, { prompt: "p", model: "m", inputs: { kind: "edit", cast: [], image: true } });
    const [key] = keysOf("PUT");
    expect(keysOf("PUT")).toHaveLength(1);
    expect(key.startsWith("film-a/screen-test/")).toBe(true);
    expect(saved.file).toBe(key);
    expect(toClientScreenTest("film-a", saved).image).toBe(`${R2_PUBLIC}/${key}`);
    expect(await mediaOnDisk(root)).toEqual([]);
  });
});
