import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProject, deleteProject, loadProjects, renameProject, setActiveProject } from "./projects";

beforeEach(() => vi.stubGlobal("fetch", vi.fn()));
afterEach(() => vi.unstubAllGlobals());

describe("project client", () => {
  it("shows the server's reason when a create, rename or delete is refused", async () => {
    const error = 'A project called "Pilot" already exists';
    vi.mocked(fetch).mockImplementation(async () => Response.json({ error }, { status: 400 }));
    await expect(createProject("Pilot")).rejects.toThrow(error);
    await expect(renameProject("film", "Pilot")).rejects.toThrow(error);
    await expect(deleteProject("film")).rejects.toThrow(error);
  });

  it("does not report a failed load or switch as done", async () => {
    vi.mocked(fetch).mockImplementation(async () => Response.json({ error: "down" }, { status: 500 }));
    await expect(loadProjects()).rejects.toThrow("Failed to load projects");
    await expect(setActiveProject("film")).rejects.toThrow("Failed to switch project");
  });
});
