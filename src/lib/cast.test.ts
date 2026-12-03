import { afterEach, describe, expect, it, vi } from "vitest";
import { createMember, deleteMember, loadCast, transferMember, updateMember } from "./cast";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

afterEach(() => vi.unstubAllGlobals());

describe("cast client", () => {
  it("treats a failed active-project load as an empty roster and a named project as an error", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ error: "down" }, 500));

    await expect(loadCast()).resolves.toEqual([]);
    await expect(loadCast("pilot")).rejects.toThrow(/cast/);
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual(["/api/cast", "/api/cast?project=pilot"]);
  });

  it("encodes project and member ids so they stay one path segment", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => json({ id: "a/b", name: "Ana" }));

    await loadCast("pilot/2");
    await createMember("Ana", "pilot/2");
    await updateMember("cast-1", { sheet: "data:image/png;base64,eA==", stageColor: null }, "pilot/2");
    await deleteMember("cast-1", "pilot/2");
    await transferMember("pilot/2", "a/b", "other project", "move");

    expect(fetchMock.mock.calls.map((call) => [call[0], (call[1] as RequestInit | undefined)?.method])).toEqual([
      ["/api/cast?project=pilot%2F2", undefined],
      ["/api/cast?project=pilot%2F2", "POST"],
      ["/api/cast/cast-1?project=pilot%2F2", "PATCH"],
      ["/api/cast/cast-1?project=pilot%2F2", "DELETE"],
      ["/api/cast/a%2Fb?project=pilot%2F2", "POST"],
    ]);
    expect(JSON.parse(String(fetchMock.mock.calls[2][1]?.body))).toEqual({
      sheet: "data:image/png;base64,eA==",
      stageColor: null,
    });
    expect(JSON.parse(String(fetchMock.mock.calls[4][1]?.body))).toEqual({
      targetProjectId: "other project",
      mode: "move",
    });
  });

  it("surfaces the server's transfer error", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ error: "Choose a different destination project" }, 400));
    await expect(transferMember("a", "m", "a", "move")).rejects.toThrow(/different destination/);
  });
});
