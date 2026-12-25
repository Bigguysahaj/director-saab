import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadTakes, saveTakes } from "@/lib/history";
import { FALLBACK_MODELS } from "@/lib/models";
import { Studio } from "./Studio";

let polled: number;

function setup(pollStatus: string) {
  polled = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const json = (b: unknown) => new Response(JSON.stringify(b));
    if (url === "/api/projects") return json({ projects: [{ id: "p1", name: "P1", createdAt: 1 }], activeId: "p1" });
    if (url === "/api/generate" && init?.method === "POST") return json({ id: "job-1", status: "pending" });
    if (url === "/api/generate/job-1") {
      polled++;
      return json({ id: "job-1", status: pollStatus });
    }
    if (url === "/api/models") return json({ models: FALLBACK_MODELS, live: false });
    if (url.startsWith("/api/cast")) return json([]);
    throw new Error(`Unexpected request: ${url}`);
  });
  render(<Studio />);
}

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("Studio takes", () => {
  it("adds the take to Dailies as pending as soon as the job is created", async () => {
    setup("in_progress");
    await waitFor(() => expect(screen.getByTestId("active-project").textContent).toBe("P1"));
    fireEvent.change(screen.getByPlaceholderText(/A lone figure walks/), { target: { value: "a dog runs" } });
    await waitFor(() => expect((screen.getByRole("button", { name: "Action" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Action" }));
    await waitFor(() => expect(loadTakes("p1")).toMatchObject([{ id: "job-1", status: "pending", prompt: "a dog runs" }]));
    expect(polled).toBe(0);
  });

  it("resumes polling a pending take after a reload and settles it", async () => {
    saveTakes("p1", [{ id: "job-1", prompt: "a dog", model: "m", modelLabel: "Model", createdAt: 1, status: "pending" }]);
    setup("completed");
    await waitFor(() => expect(loadTakes("p1")).toMatchObject([{ id: "job-1", status: "completed", createdAt: 1, videoUrl: expect.any(String) }]));
    expect(polled).toBe(1);
  });
});
