import { beforeEach, describe, expect, it, vi } from "vitest";
import { createProject, deleteProject, loadProjects, renameProject, setActiveProject } from "./projects";

function json(body: unknown, status = 200) {
  return Response.json(body, { status });
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
});

describe("project client", () => {
  it("loads the list and throws when the request fails", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(json({ projects: [{ id: "default", name: "Default" }], activeId: "default" }));
    await expect(loadProjects()).resolves.toMatchObject({ activeId: "default" });
    expect(vi.mocked(fetch).mock.calls[0][1]).toMatchObject({ cache: "no-store" });

    vi.mocked(fetch).mockResolvedValueOnce(json({ error: "down" }, 500));
    await expect(loadProjects()).rejects.toThrow("Failed to load projects");
  });

  it("creates a project and surfaces the server's reason", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(json({ id: "pilot", name: "Pilot", createdAt: 1 }, 201));
    await expect(createProject("Pilot")).resolves.toMatchObject({ id: "pilot", name: "Pilot" });
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe("/api/projects");
    expect(init).toMatchObject({ method: "POST", body: JSON.stringify({ name: "Pilot" }) });

    vi.mocked(fetch).mockResolvedValueOnce(json({ error: 'A project called "Pilot" already exists' }, 400));
    await expect(createProject("Pilot")).rejects.toThrow(/already exists/);

    vi.mocked(fetch).mockResolvedValueOnce(json({}, 400));
    await expect(createProject("Pilot")).rejects.toThrow("Failed to create project");
  });

  it("switches the active project only after a successful response", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(json({ id: "pilot", name: "Pilot", createdAt: 1 }));
    await expect(setActiveProject("pilot")).resolves.toMatchObject({ id: "pilot" });
    expect(vi.mocked(fetch).mock.calls[0][1]).toMatchObject({ method: "PATCH", body: JSON.stringify({ activeId: "pilot" }) });

    vi.mocked(fetch).mockResolvedValueOnce(new Response("nope", { status: 404 }));
    await expect(setActiveProject("missing")).rejects.toThrow("Failed to switch project");
  });

  it("renames and deletes with the server's error", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(json({ id: "pilot", name: "Season 1", createdAt: 1 }));
    await expect(renameProject("pilot", "Season 1")).resolves.toMatchObject({ name: "Season 1" });
    expect(vi.mocked(fetch).mock.calls[0][1]).toMatchObject({
      method: "PATCH",
      body: JSON.stringify({ id: "pilot", name: "Season 1" }),
    });

    vi.mocked(fetch).mockResolvedValueOnce(json({ error: "Project name is required" }, 400));
    await expect(renameProject("pilot", "")).rejects.toThrow("Project name is required");

    const list = { projects: [{ id: "default", name: "Default", createdAt: 1 }], activeId: "default" };
    vi.mocked(fetch).mockResolvedValueOnce(json(list));
    await expect(deleteProject("pilot")).resolves.toEqual(list);
    expect(vi.mocked(fetch).mock.calls.at(-1)?.[1]).toMatchObject({ method: "DELETE", body: JSON.stringify({ id: "pilot" }) });

    vi.mocked(fetch).mockResolvedValueOnce(json({ error: "Project pilot not found" }, 404));
    await expect(deleteProject("pilot")).rejects.toThrow("Project pilot not found");
  });
});
