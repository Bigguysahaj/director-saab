import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMember, deleteMember, updateMember, urlToDataUrl } from "./cast";

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
});

describe("cast client", () => {
  it("encodes the member and project on update and throws when the save fails", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ id: "cast-1", name: "Ana" }));
    await updateMember("cast-1", { name: "Ana", stageColor: null }, "pilot id");
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe("/api/cast/cast-1?project=pilot%20id");
    expect(init).toMatchObject({ method: "PATCH", body: JSON.stringify({ name: "Ana", stageColor: null }) });

    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: "Cast member cast-1 not found" }, { status: 404 }));
    await expect(updateMember("cast-1", { name: "Ana" })).rejects.toThrow("Failed to update cast member");
  });

  it("posts a new member to the encoded project and throws when the roster rejects it", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ id: "cast-1", name: "Ana" }));
    await expect(createMember("Ana", "pilot id")).resolves.toMatchObject({ id: "cast-1" });
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe("/api/cast?project=pilot%20id");
    expect(init).toMatchObject({ method: "POST", body: JSON.stringify({ name: "Ana" }) });

    vi.mocked(fetch).mockResolvedValueOnce(new Response("{}", { status: 400 }));
    await expect(createMember("")).rejects.toThrow("Failed to create cast member");
  });

  it("sends DELETE for the encoded member", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 200 }));
    await deleteMember("cast-1", "p 1");
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe("/api/cast/cast-1?project=p%201");
    expect(vi.mocked(fetch).mock.calls[0][1]).toMatchObject({ method: "DELETE" });
  });

  it("turns a loaded image into a data URL and refuses a failed fetch", async () => {
    vi.mocked(fetch).mockResolvedValueOnce({ ok: false } as Response);
    await expect(urlToDataUrl("/missing.png")).rejects.toThrow("Couldn't load that image.");

    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      blob: async () => new Blob(["photo"], { type: "image/png" }),
    } as Response);
    await expect(urlToDataUrl("/sheet.png")).resolves.toBe("data:image/png;base64,cGhvdG8=");
  });
});
