import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SendTake } from "./SendTake";
import type { VideoModel } from "@/lib/types";

const model: VideoModel = {
  id: "test-model",
  label: "Test model",
  provider: "test",
  tagline: "",
  supported_durations: [5],
  supported_resolutions: ["480p"],
  supported_aspect_ratios: ["9:16"],
  supports_audio: false,
  supports_seed: false,
  supports_frame_images: false,
  supports_input_references: true,
  supports_video_reference: true,
};

afterEach(cleanup);

let fetched: string[] = [];
const CONTENTS: Record<string, string> = { "/sheet.png": "S", "/closeup.png": "C", "/cand1.png": "K" };

function setup(onSubmit = vi.fn(), candidates: string[] = ["/cand1.png"]) {
  fetched = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    if (url === "/api/cast") return new Response(JSON.stringify([
      { id: "m1", name: "Ana", sheet: "/sheet.png", closeup: "/closeup.png", candidates },
    ]));
    fetched.push(String(url));
    return { ok: true, blob: async () => new Blob([CONTENTS[String(url)] ?? "X"], { type: "image/png" }) } as Response;
  });
  render(<SendTake models={[model]} onSubmit={onSubmit} />);
  return screen.getByLabelText("Reference images");
}

function pick(input: HTMLElement, name: string, contents: string) {
  fireEvent.change(input, { target: { files: [new File([contents], name, { type: "image/png" })] } });
}

async function chooseCast() {
  await screen.findByRole("option", { name: "Ana" });
  fireEvent.change(screen.getByLabelText("Cast from sheet"), { target: { value: "m1" } });
  await screen.findByRole("img", { name: "@Image2" });
}

async function submitTake() {
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:take");
  vi.spyOn(HTMLMediaElement.prototype, "duration", "get").mockReturnValue(5);
  vi.spyOn(HTMLMediaElement.prototype, "src", "set").mockImplementation(function (this: HTMLMediaElement) {
    queueMicrotask(() => fireEvent.loadedMetadata(this));
  });
  fireEvent.change(screen.getByLabelText("Take video"), {
    target: { files: [new File(["V"], "take.mp4", { type: "video/mp4" })] },
  });
  await waitFor(() => expect((screen.getByRole("button", { name: "Preview" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Preview" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm & generate" }));
}

const videoReference = { type: "video_url", video_url: { url: "data:video/mp4;base64,Vg==" } };
const imageReference = (base64: string) => ({ type: "image_url", image_url: { url: `data:image/png;base64,${base64}` } });

describe("SendTake reference images", () => {
  it("appends images from separate picks in @Image order", async () => {
    const input = setup();
    pick(input, "a.png", "A");
    await screen.findByRole("img", { name: "@Image1" });
    pick(input, "b.png", "B");

    await waitFor(() => expect(screen.getAllByRole("img")).toHaveLength(2));
    expect(screen.getByRole("img", { name: "@Image1" }).getAttribute("src")).toBe("data:image/png;base64,QQ==");
    expect(screen.getByRole("img", { name: "@Image2" }).getAttribute("src")).toBe("data:image/png;base64,Qg==");
  });

  it("renumbers remaining images after removal", async () => {
    const input = setup();
    pick(input, "a.png", "A");
    await screen.findByRole("img", { name: "@Image1" });
    pick(input, "b.png", "B");
    await screen.findByRole("img", { name: "@Image2" });

    fireEvent.click(screen.getByRole("button", { name: "Remove @Image1" }));
    expect(screen.getAllByRole("img")).toHaveLength(1);
    expect(screen.getByRole("img", { name: "@Image1" }).getAttribute("src")).toBe("data:image/png;base64,Qg==");
  });

  it("shows a limit message and keeps three images when a fourth is picked", async () => {
    const input = setup();
    for (const [index, contents] of ["A", "B", "C"].entries()) {
      pick(input, `${contents}.png`, contents);
      await screen.findByRole("img", { name: `@Image${index + 1}` });
    }

    pick(input, "d.png", "D");
    expect((await screen.findByRole("alert")).textContent).toMatch(/3.*image|image.*3/i);
    expect(screen.getAllByRole("img")).toHaveLength(3);
  });

  it("labels the field Reference images", () => {
    setup();
    expect(screen.getByText(/^Reference images/)).toBeTruthy();
  });

  it("shows cast sheet images with @Image tags and a ticked Use cast sheet box", async () => {
    setup();
    await chooseCast();
    expect((screen.getByRole("checkbox", { name: "Use cast sheet" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole("img", { name: "@Image1" }).getAttribute("src")).toBe("data:image/png;base64,Uw==");
    expect(screen.getByRole("img", { name: "@Image2" }).getAttribute("src")).toBe("data:image/png;base64,Qw==");
    expect(screen.queryByRole("region", { name: "Take preview" })).toBeNull();
  });

  it("numbers uploads after the cast sheet", async () => {
    const input = setup();
    await chooseCast();
    pick(input, "a.png", "A");
    expect((await screen.findByRole("img", { name: "@Image3" })).getAttribute("src")).toBe("data:image/png;base64,QQ==");
  });

  it("unticking the cast sheet removes its images and renumbers uploads", async () => {
    const input = setup();
    await chooseCast();
    pick(input, "a.png", "A");
    await screen.findByRole("img", { name: "@Image3" });
    fireEvent.click(screen.getByRole("checkbox", { name: "Use cast sheet" }));
    expect(screen.getAllByRole("img")).toHaveLength(1);
    expect(screen.getByRole("img", { name: "@Image1" }).getAttribute("src")).toBe("data:image/png;base64,QQ==");
  });

  it("re-ticking puts the cast sheet back ahead of uploads", async () => {
    const input = setup();
    await chooseCast();
    pick(input, "a.png", "A");
    await screen.findByRole("img", { name: "@Image3" });
    const checkbox = screen.getByRole("checkbox", { name: "Use cast sheet" });
    fireEvent.click(checkbox);
    fireEvent.click(checkbox);
    expect(screen.getByRole("img", { name: "@Image1" }).getAttribute("src")).toBe("data:image/png;base64,Uw==");
    expect(screen.getByRole("img", { name: "@Image2" }).getAttribute("src")).toBe("data:image/png;base64,Qw==");
    expect(screen.getByRole("img", { name: "@Image3" }).getAttribute("src")).toBe("data:image/png;base64,QQ==");
  });

  it("sends cast sheet then uploads in input_references order", async () => {
    const onSubmit = vi.fn();
    const input = setup(onSubmit);
    await chooseCast();
    pick(input, "a.png", "A");
    await screen.findByRole("img", { name: "@Image3" });
    await submitTake();
    expect(onSubmit.mock.calls[0][0].input_references).toEqual([
      videoReference, imageReference("Uw=="), imageReference("Qw=="), imageReference("QQ=="),
    ]);
  });

  it("leaves the cast sheet out of the request when unticked", async () => {
    const onSubmit = vi.fn();
    const input = setup(onSubmit);
    await chooseCast();
    pick(input, "a.png", "A");
    await screen.findByRole("img", { name: "@Image3" });
    fireEvent.click(screen.getByRole("checkbox", { name: "Use cast sheet" }));
    await submitTake();
    expect(onSubmit.mock.calls[0][0].input_references).toEqual([videoReference, imageReference("QQ==")]);
    expect(onSubmit.mock.calls[0][0].prompt).toContain("@Image1");
  });

  it("sends only the video when unticked and no uploads", async () => {
    const onSubmit = vi.fn();
    setup(onSubmit);
    await chooseCast();
    fireEvent.click(screen.getByRole("checkbox", { name: "Use cast sheet" }));
    expect((screen.getByLabelText("Take prompt") as HTMLTextAreaElement).value).not.toContain("@Image1");
    await submitTake();
    expect(onSubmit.mock.calls[0][0].input_references).toEqual([videoReference]);
    expect(onSubmit.mock.calls[0][0].prompt).not.toContain("@Image1");
  });

  it("adds an image dropped onto the reference images field", async () => {
    const input = setup();
    fireEvent.drop(input, { dataTransfer: { files: [new File(["A"], "a.png", { type: "image/png" })] } });
    expect((await screen.findByRole("img", { name: "@Image1" })).getAttribute("src")).toBe("data:image/png;base64,QQ==");
    fireEvent.drop(input, { dataTransfer: { files: ["B", "C", "D", "E"].map((s) => new File([s], `${s}.png`, { type: "image/png" })) } });
    expect((await screen.findByRole("alert")).textContent).toMatch(/3.*image|image.*3/i);
    expect(screen.getAllByRole("img")).toHaveLength(3);
  });
});

describe("SendTake files and billed length", () => {
  const priced: VideoModel = { ...model, supported_durations: [4, 5, 8] };

  /** Renders the panel and picks a video whose browser-reported length is `duration()`. */
  function pickClip(duration: () => number, onSubmit = vi.fn()) {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("[]"));
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:take");
    vi.spyOn(HTMLMediaElement.prototype, "duration", "get").mockImplementation(duration);
    vi.spyOn(HTMLMediaElement.prototype, "src", "set").mockImplementation(function (this: HTMLMediaElement) {
      queueMicrotask(() => fireEvent.loadedMetadata(this));
    });
    render(<SendTake models={[priced]} onSubmit={onSubmit} />);
    fireEvent.change(screen.getByLabelText("Take video"), {
      target: { files: [new File(["V"], "take.mp4", { type: "video/mp4" })] },
    });
    return onSubmit;
  }

  async function previewAndConfirm() {
    const preview = screen.getByRole("button", { name: "Preview" }) as HTMLButtonElement;
    await waitFor(() => expect(preview.disabled).toBe(false));
    fireEvent.click(preview);
    fireEvent.click(await screen.findByRole("button", { name: "Confirm & generate" }));
  }

  it.each([[4.4, 4], [4.6, 5]])("bills a %s s clip as %s s", async (seconds, billed) => {
    const onSubmit = pickClip(() => seconds);
    await previewAndConfirm();
    expect(onSubmit.mock.calls[0][0].duration).toBe(billed);
  });

  it("finds the real length of a recording that reports Infinity", async () => {
    let seconds = Infinity;
    vi.spyOn(HTMLMediaElement.prototype, "currentTime", "set").mockImplementation(function (this: HTMLMediaElement) {
      seconds = 4.2;
      queueMicrotask(() => fireEvent.timeUpdate(this));
    });
    const onSubmit = pickClip(() => seconds);
    await previewAndConfirm();
    expect(onSubmit.mock.calls[0][0].duration).toBe(4);
  });

  it("shows an error and blocks Preview when the clip's length can't be read", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("[]"));
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:take");
    vi.spyOn(HTMLMediaElement.prototype, "src", "set").mockImplementation(function (this: HTMLMediaElement) {
      queueMicrotask(() => fireEvent.error(this));
    });
    render(<SendTake models={[priced]} onSubmit={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Take video"), {
      target: { files: [new File(["V"], "take.mp4", { type: "video/mp4" })] },
    });
    expect((await screen.findByRole("alert")).textContent).toMatch(/video file's length/i);
    expect((screen.getByRole("button", { name: "Preview" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("takes images the browser gave no type, and skips files that aren't images", async () => {
    const input = setup();
    fireEvent.change(input, {
      target: {
        files: [
          new File(["H"], "face.HEIC", { type: "" }),
          new File(["T"], "notes.txt", { type: "" }),
          new File(["P"], "photo.png", { type: "application/pdf" }),
          new File(["J"], "still.JPEG", { type: "" }),
        ],
      },
    });
    await waitFor(() => expect(screen.getAllByRole("img")).toHaveLength(2));
    expect(screen.getByRole("img", { name: "@Image1" }).getAttribute("src")).toContain("SA==");
    expect(screen.getByRole("img", { name: "@Image2" }).getAttribute("src")).toContain("Sg==");
  });

  it("names the voice line in the default prompt", async () => {
    setup();
    const prompt = screen.getByLabelText("Take prompt") as HTMLTextAreaElement;
    expect(prompt.value).not.toContain("@Audio1");
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:audio");
    vi.spyOn(HTMLMediaElement.prototype, "duration", "get").mockReturnValue(3);
    vi.spyOn(HTMLMediaElement.prototype, "src", "set").mockImplementation(function (this: HTMLMediaElement) {
      queueMicrotask(() => fireEvent.loadedMetadata(this));
    });
    fireEvent.change(screen.getByLabelText("Voice line"), {
      target: { files: [new File(["A"], "line.mp3", { type: "audio/mpeg" })] },
    });
    await waitFor(() => expect(prompt.value).toContain("@Audio1"));
  });
});

describe("SendTake cast image ticks", () => {
  it("attaches a ticked candidate after the sheets, with uploads after it", async () => {
    const onSubmit = vi.fn();
    const input = setup(onSubmit);
    await chooseCast();
    expect(fetched).not.toContain("/cand1.png");
    pick(input, "a.png", "A");
    await screen.findByRole("img", { name: "@Image3" });
    fireEvent.click(screen.getByRole("checkbox", { name: "Send Ana candidate 1" }));
    expect((await screen.findByRole("img", { name: "@Image4" })).getAttribute("src")).toBe("data:image/png;base64,QQ==");
    expect(screen.getByRole("img", { name: "@Image3" }).getAttribute("src")).toBe("data:image/png;base64,Sw==");
    expect(fetched).toContain("/cand1.png");
    await submitTake();
    expect(onSubmit.mock.calls[0][0].input_references).toEqual([
      videoReference, imageReference("Uw=="), imageReference("Qw=="), imageReference("Sw=="), imageReference("QQ=="),
    ]);
  });

  it("sends only what is ticked, down to no cast images", async () => {
    const onSubmit = vi.fn();
    setup(onSubmit);
    await chooseCast();
    fireEvent.click(screen.getByRole("checkbox", { name: "Send Ana sheet" }));
    await waitFor(() => expect(screen.queryByRole("img", { name: "@Image2" })).toBeNull());
    expect(screen.getByRole("img", { name: "@Image1" }).getAttribute("src")).toBe("data:image/png;base64,Qw==");
    expect((screen.getByRole("checkbox", { name: "Send Ana close-up" }) as HTMLInputElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("checkbox", { name: "Send Ana close-up" }));
    await waitFor(() => expect(screen.queryByRole("img", { name: "@Image1" })).toBeNull());
    await submitTake();
    expect(onSubmit.mock.calls[0][0].input_references).toEqual([videoReference]);
  });

  it("catches going over the 9-image limit on Preview", async () => {
    const onSubmit = vi.fn();
    const candidates = Array.from({ length: 8 }, (_, i) => `/c${i}.png`);
    setup(onSubmit, candidates);
    await chooseCast();
    for (let i = 1; i <= 8; i++) fireEvent.click(screen.getByRole("checkbox", { name: `Send Ana candidate ${i}` }));
    await screen.findByRole("img", { name: "@Image10" });
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:take");
    vi.spyOn(HTMLMediaElement.prototype, "duration", "get").mockReturnValue(5);
    vi.spyOn(HTMLMediaElement.prototype, "src", "set").mockImplementation(function (this: HTMLMediaElement) {
      queueMicrotask(() => fireEvent.loadedMetadata(this));
    });
    fireEvent.change(screen.getByLabelText("Take video"), { target: { files: [new File(["V"], "take.mp4", { type: "video/mp4" })] } });
    await waitFor(() => expect((screen.getByRole("button", { name: "Preview" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect((await screen.findByText(/At most 9 reference images \(got 10\)/))).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

