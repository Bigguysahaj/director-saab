// @vitest-environment node
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createMember, readRoster } from "@/lib/castStore";
import { listProjects } from "@/lib/projectStore";
import { PATCH } from "./route";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "director-cast-api-"));
  vi.stubEnv("DIRECTOR_DATA_DIR", root);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

const patch = (id: string, body: unknown) =>
  PATCH(new Request(`http://x/api/cast/${id}`, { method: "PATCH", body: JSON.stringify(body) }), {
    params: Promise.resolve({ id }),
  });

describe("PATCH /api/cast/[id]", () => {
  it("PATCH with a bad image returns 400", async () => {
    const { activeId } = await listProjects();
    const member = await createMember(activeId, "Ana");
    for (const photo of ["not a data url", "data:text/html;base64,PGI+"]) {
      const res = await patch(member.id, { photo });
      expect(res.status, photo).toBe(400);
      expect((await res.json()).error).toBeTruthy();
    }
    expect((await readRoster(activeId))[0].photo).toBeNull();
  });

  it("PATCH an unknown member returns 404", async () => {
    await listProjects();
    expect((await patch("cast-missing", { name: "x" })).status).toBe(404);
  });
});
