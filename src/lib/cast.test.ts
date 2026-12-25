import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMember, loadCast, transferMember, updateMember, urlToDataUrl } from "./cast";

beforeEach(() => vi.stubGlobal("fetch", vi.fn()));
afterEach(() => vi.unstubAllGlobals());

describe("cast client", () => {
  it("does not report a failed load or save as done", async () => {
    vi.mocked(fetch).mockImplementation(async () => Response.json({ error: "down" }, { status: 500 }));
    await expect(loadCast("pilot")).rejects.toThrow("Failed to load cast");
    await expect(createMember("Ana", "pilot")).rejects.toThrow("Failed to create cast member");
    await expect(updateMember("cast-1", { name: "Ana" }, "pilot")).rejects.toThrow("Failed to update cast member");
  });

  it("shows the server's reason when a transfer fails", async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json({ error: "Project gone not found" }, { status: 404 }));
    await expect(transferMember("pilot", "cast-1", "gone", "move")).rejects.toThrow("Project gone not found");
  });

  it("turns an image into a data URL, and never an error page into a paid reference", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response("nope", { status: 404 }));
    await expect(urlToDataUrl("/missing.png")).rejects.toThrow("Couldn't load that image.");

    vi.mocked(fetch).mockResolvedValueOnce({ ok: true, blob: async () => new Blob(["photo"], { type: "image/png" }) } as Response);
    await expect(urlToDataUrl("/sheet.png")).resolves.toBe("data:image/png;base64,cGhvdG8=");
  });
});
