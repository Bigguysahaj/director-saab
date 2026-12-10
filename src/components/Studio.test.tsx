import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Studio } from "./Studio";
import { loadTakes } from "@/lib/history";
import type { Take, VideoModel } from "@/lib/types";

const talkie: VideoModel = {
  id: "talkie",
  label: "Talkie",
  provider: "Lab",
  tagline: "with sound",
  supported_durations: [4, 6, 8, 10, 12],
  supported_resolutions: ["480p", "720p", "1080p"],
  supported_aspect_ratios: ["16:9", "4:3", "1:1", "9:16"],
  supports_audio: true,
  supports_seed: true,
  supports_frame_images: true,
  supports_input_references: false,
  supports_video_reference: false,
};

const silent: VideoModel = {
  id: "silent-cam",
  label: "Silent Cam",
  provider: "Lab",
  tagline: "no sound",
  supported_durations: [4, 5, 6],
  supported_resolutions: ["480p", "720p", "4K"],
  supported_aspect_ratios: ["4:3", "1:1", "9:16"],
  supports_audio: false,
  supports_seed: false,
  supports_frame_images: false,
  supports_input_references: false,
  supports_video_reference: false,
};

const projects = [
  { id: "default", name: "Default", createdAt: 1 },
  { id: "gini-first-vid", name: "Gini-first-vid", createdAt: 2 },
];

const posts: unknown[] = [];
let activeId = "default";
let poll: { status: string; error?: string; usage?: { cost: number } } = {
  status: "completed",
  usage: { cost: 0.21 },
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function take(id: string): Take {
  return { id, prompt: id, model: "m", modelLabel: "Model", createdAt: 1, status: "completed" };
}

beforeEach(() => {
  localStorage.clear();
  posts.length = 0;
  activeId = "default";
  poll = { status: "completed", usage: { cost: 0.21 } };
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url === "/api/models") return json({ models: [talkie, silent], live: true });
    if (url === "/api/cast") return json([]);
    if (url === "/api/projects" && method === "GET") return json({ projects, activeId });
    if (url === "/api/projects" && method === "PATCH") {
      activeId = JSON.parse(String(init?.body)).activeId;
      return json(projects.find((p) => p.id === activeId));
    }
    if (url === "/api/projects" && method === "DELETE") {
      const id = JSON.parse(String(init?.body)).id as string;
      const remaining = projects.filter((p) => p.id !== id);
      if (activeId === id) activeId = remaining[0].id;
      return json({ projects: remaining, activeId });
    }
    if (url === "/api/generate" && method === "POST") {
      posts.push(JSON.parse(String(init?.body)));
      return json({ id: "job-1", status: "pending" });
    }
    if (url === "/api/generate/job-1") return json({ id: "job-1", ...poll });
    return json({ error: `unexpected ${method} ${url}` }, 500);
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

async function flush() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function openStudio() {
  render(<Studio />);
  await screen.findByText("Talkie");
  await flush();
}

function promptBox() {
  return screen.getByPlaceholderText(/A lone figure/);
}

async function action(text: string) {
  fireEvent.change(promptBox(), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Action" }));
  await flush();
}

describe("Studio generate request", () => {
  it("sends the middle catalog option, a trimmed prompt, seed 0, and the first frame", async () => {
    await openStudio();
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["A"], "frame.png", { type: "image/png" })] } });
    await screen.findByAltText("Reference frame");
    fireEvent.change(screen.getByPlaceholderText("random"), { target: { value: "0" } });

    await action("  a dog  ");

    expect(posts).toEqual([
      {
        model: "talkie",
        prompt: "a dog",
        duration: 8,
        resolution: "720p",
        aspect_ratio: "1:1",
        seed: 0,
        generate_audio: true,
        frame_images: [
          {
            type: "image_url",
            image_url: { url: expect.stringMatching(/^data:image\/png;base64,/) },
            frame_type: "first_frame",
          },
        ],
        project: "default",
      },
    ]);
  });

  it("sends generate_audio false when sound is turned off", async () => {
    await openStudio();
    fireEvent.click(screen.getByRole("button", { name: "Audio on" }));
    await action("a dog");
    expect(posts[0]).toMatchObject({ model: "talkie", generate_audio: false, prompt: "a dog" });
    expect(posts[0]).not.toHaveProperty("frame_images");
    expect(posts[0]).not.toHaveProperty("seed");
  });

  it("omits audio and a reference frame the model cannot use, and picks that model's middle options", async () => {
    await openStudio();
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["A"], "frame.png", { type: "image/png" })] } });
    await screen.findByAltText("Reference frame");

    fireEvent.click(screen.getByRole("button", { name: /Talkie/ }));
    fireEvent.click(screen.getByRole("button", { name: /Silent Cam/ }));
    await flush();

    expect(screen.queryByAltText("Reference frame")).toBeNull();
    expect(screen.queryByPlaceholderText("random")).toBeNull();
    await action("a dog");

    expect(posts).toEqual([
      {
        model: "silent-cam",
        prompt: "a dog",
        duration: 5,
        resolution: "720p",
        aspect_ratio: "1:1",
        project: "default",
      },
    ]);
  });

  it("does not start a paid job from a whitespace prompt", async () => {
    await openStudio();
    fireEvent.change(promptBox(), { target: { value: "   " } });
    const button = screen.getByRole("button", { name: "Action" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    button.removeAttribute("disabled");
    fireEvent.click(button);
    await flush();
    expect(posts).toEqual([]);
  });

  it("keeps a finished take on the project it was sent from after a switch", async () => {
    await openStudio();
    await action("a dog");
    expect(posts).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Switch project" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Gini-first-vid" }));
    await flush();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    await flush();

    expect(loadTakes("default")).toMatchObject([
      {
        id: "job-1",
        prompt: "a dog",
        model: "talkie",
        modelLabel: "Talkie",
        duration: 8,
        resolution: "720p",
        aspectRatio: "1:1",
        status: "completed",
        videoUrl: "/api/generate/job-1/content?index=0",
        cost: 0.21,
      },
    ]);
    expect(loadTakes("gini-first-vid")).toEqual([]);
    expect(screen.queryByText("Dailies")).toBeNull();
  });

  it("clears only the deleted project's reel", async () => {
    localStorage.setItem("director.dailies.v1", JSON.stringify([take("default-take"), take("other-take")]));
    localStorage.setItem("director.dailies.v1:gini-first-vid", JSON.stringify([take("gini-take")]));
    await openStudio();
    expect(screen.getByText("default-take")).toBeTruthy();

    fireEvent.click(screen.getAllByRole("button", { name: "Remove take" })[0]);
    expect(loadTakes("default").map((t) => t.id)).toEqual(["other-take"]);
    expect(loadTakes("gini-first-vid").map((t) => t.id)).toEqual(["gini-take"]);

    fireEvent.click(screen.getByRole("button", { name: "Switch project" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete project" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));
    await flush();

    expect(loadTakes("default")).toEqual([]);
    expect(loadTakes("gini-first-vid").map((t) => t.id)).toEqual(["gini-take"]);
    expect(screen.getByTestId("active-project").textContent).toBe("Gini-first-vid");
  });
});
