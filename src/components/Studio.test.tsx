import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadTakes, saveTakes } from "@/lib/history";
import { FALLBACK_MODELS } from "@/lib/models";
import type { Take, VideoModel } from "@/lib/types";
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

describe("Studio generate request and projects", () => {
  const talkie: VideoModel = {
    id: "talkie", label: "Talkie", provider: "Lab", tagline: "with sound",
    supported_durations: [4, 6, 8, 10, 12], supported_resolutions: ["480p", "720p", "1080p"], supported_aspect_ratios: ["16:9", "1:1", "9:16"],
    supports_audio: true, supports_seed: true, supports_frame_images: true, supports_input_references: false, supports_video_reference: false,
  };
  const silent: VideoModel = {
    ...talkie, id: "silent-cam", label: "Silent Cam", tagline: "no sound", supported_durations: [4, 5, 6],
    supports_audio: false, supports_seed: false, supports_frame_images: false,
  };
  const FILMS = [{ id: "default", name: "Default", createdAt: 1 }, { id: "film-b", name: "Film B", createdAt: 2 }];
  const done = (id: string): Take => ({ id, prompt: id, model: "m", modelLabel: "Model", createdAt: 1, status: "completed" });
  let sent: Record<string, unknown>[];

  async function openStudio() {
    sent = [];
    let activeId = "default";
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      if (url === "/api/models") return Response.json({ models: [talkie, silent], live: true });
      if (url.startsWith("/api/cast")) return Response.json([]);
      if (url === "/api/projects" && init?.method === "PATCH") {
        activeId = body.activeId;
        return Response.json(FILMS.find((p) => p.id === activeId));
      }
      if (url === "/api/projects" && init?.method === "DELETE") {
        const projects = FILMS.filter((p) => p.id !== body.id);
        return Response.json({ projects, activeId: projects[0].id });
      }
      if (url === "/api/projects") return Response.json({ projects: FILMS, activeId });
      if (url === "/api/generate") {
        sent.push(body);
        return Response.json({ id: "job-1", status: "pending" });
      }
      if (url === "/api/generate/job-1") return Response.json({ id: "job-1", status: "completed", usage: { cost: 0.21 } });
      throw new Error(`Unexpected request: ${url}`);
    });
    render(<Studio />);
    await screen.findByText("Talkie");
    await waitFor(() => expect(screen.getByTestId("active-project").textContent).toBe("Default"));
  }

  const action = () => screen.getByRole("button", { name: "Action" }) as HTMLButtonElement;
  const typePrompt = (value: string) => fireEvent.change(screen.getByPlaceholderText(/A lone figure walks/), { target: { value } });

  async function send(prompt: string) {
    typePrompt(prompt);
    fireEvent.click(action());
    await waitFor(() => expect(loadTakes("default").map((t) => t.id)).toContain("job-1"));
  }

  async function addFrame() {
    // The input is hidden behind a button, so it has no label to find it by.
    const input = document.querySelector('input[type="file"][accept^="image"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["A"], "frame.png", { type: "image/png" })] } });
    await screen.findByAltText("Reference frame");
  }

  it("sends what is on screen: middle options, trimmed prompt, seed 0, first frame", async () => {
    await openStudio();
    typePrompt("   ");
    expect(action().disabled).toBe(true);
    await addFrame();
    fireEvent.change(screen.getByPlaceholderText("random"), { target: { value: "0" } });
    await send("  a dog  ");
    expect(sent).toEqual([{
      model: "talkie", prompt: "a dog", duration: 8, resolution: "720p", aspect_ratio: "1:1", seed: 0, generate_audio: true, project: "default",
      frame_images: [{ type: "image_url", image_url: { url: "data:image/png;base64,QQ==" }, frame_type: "first_frame" }],
    }]);
  });

  it("asks for no sound when audio is off", async () => {
    await openStudio();
    fireEvent.click(screen.getByRole("button", { name: "Audio on" }));
    await send("a dog");
    expect(sent[0].generate_audio).toBe(false);
  });

  it("drops the frame, sound and length that a newly picked model can't use", async () => {
    await openStudio();
    await addFrame();
    fireEvent.click(screen.getByRole("button", { name: /Talkie/ }));
    fireEvent.click(screen.getByRole("button", { name: /Silent Cam/ }));
    expect(screen.queryByAltText("Reference frame")).toBeNull();
    await send("a dog");
    expect(sent).toEqual([{ model: "silent-cam", prompt: "a dog", duration: 5, resolution: "720p", aspect_ratio: "1:1", project: "default" }]);
  });

  it("finishes a take in the project it was sent from after a switch", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    try {
      await openStudio();
      await send("a dog");
      fireEvent.click(screen.getByRole("button", { name: "Switch project" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Film B" }));
      await waitFor(() => expect(screen.getByTestId("active-project").textContent).toBe("Film B"));
      await act(() => vi.advanceTimersByTimeAsync(3000));
      expect(loadTakes("default")).toMatchObject([{ id: "job-1", status: "completed", cost: 0.21, duration: 8 }]);
      expect(loadTakes("film-b")).toEqual([]);
      expect(screen.queryByText("Dailies")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("removes one take, or one project's takes, and leaves the rest", async () => {
    saveTakes("default", [done("one"), done("two")]);
    saveTakes("film-b", [done("other film")]);
    await openStudio();
    fireEvent.click((await screen.findAllByRole("button", { name: "Remove take" }))[0]);
    expect(loadTakes("default").map((t) => t.id)).toEqual(["two"]);

    fireEvent.click(screen.getByRole("button", { name: "Switch project" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete project" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));
    await screen.findByText("other film");
    expect(screen.getByTestId("active-project").textContent).toBe("Film B");
    expect(loadTakes("default")).toEqual([]);
    expect(loadTakes("film-b").map((t) => t.id)).toEqual(["other film"]);
  });
});
