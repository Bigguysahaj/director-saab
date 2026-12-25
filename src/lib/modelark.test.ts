// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { generateImage } from "./modelark";

const request = {
  model: "modelark/seedream-4-5-251128",
  prompt: "Keep the actor recognizable",
  input_references: [
    { type: "image_url" as const, image_url: { url: "data:image/png;base64,AAA" } },
    { type: "image_url" as const, image_url: { url: "data:image/jpeg;base64,BBB" } },
  ],
};

beforeEach(() => vi.stubEnv("ARK_API_KEY", "test"));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("ModelArk image generation", () => {
  it("sends Seedream's request shape and normalizes response cost", async () => {
    const fetchMock = vi.fn(async (...args: Parameters<typeof fetch>) => {
      expect(args).toHaveLength(2);
      return Response.json({
        data: [{ b64_json: "AAA", size: "2048x2048" }],
        usage: { generated_images: 1 },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(generateImage(request)).resolves.toEqual({
      data: [{ b64_json: "AAA", media_type: "image/jpeg" }],
      usage: { cost: 0.04 },
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, options] = fetchMock.mock.calls[0];
    expect(options).toBeDefined();
    expect(url).toBe("https://ark.ap-southeast.bytepluses.com/api/v3/images/generations");
    expect(options?.method).toBe("POST");
    expect((options?.headers as Record<string, string>).Authorization).toBe("Bearer test");
    expect(JSON.parse(options?.body as string)).toMatchObject({
      model: "seedream-4-5-251128",
      prompt: request.prompt,
      image: ["data:image/png;base64,AAA", "data:image/jpeg;base64,BBB"],
      response_format: "b64_json",
      watermark: false,
      size: "2K",
    });
  });

  it("doesn't call Ark for a model with no known price or a reference that isn't an image", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(generateImage({ ...request, model: "modelark/not-a-model" })).rejects.toThrow("Unknown ModelArk image model");
    await expect(generateImage({
      ...request,
      input_references: [{ type: "video_url", video_url: { url: "https://cdn.example.com/clip.mp4" } }],
    })).rejects.toThrow("image references only");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["dola-seedream-5-0-pro-260628", "2000x1300", 0.045], // exactly 2.6 megapixels
    ["dola-seedream-5-0-pro-260628", "2000x1301", 0.09],
    ["dola-seedream-5-0-pro-260628", "2K", 0.045], // a size with no pixel count
    ["seedream-4-5-251128", "4096x4096", 0.04], // only Pro costs more when large
  ])("prices %s at %s as $%d", async (model, size, cost) => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ data: [{ b64_json: "AAA", size }] })));
    expect((await generateImage({ ...request, model: `modelark/${model}` })).usage?.cost).toBe(cost);
  });

  it("gives the status when Ark's reply isn't JSON", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("bad gateway", { status: 502 })));
    await expect(generateImage(request)).rejects.toThrow("(502): invalid response");
  });

  it.each([200, 400])("surfaces Ark error codes on HTTP %i", async (status) => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      error: { code: "InputImageSensitiveContentDetected", message: "image rejected" },
    }, { status })));
    await expect(generateImage(request)).rejects.toThrow("InputImageSensitiveContentDetected");
  });

  it("sums each returned image when the billed count matches, including a pro size over 2.6MP", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      data: [
        { b64_json: "BIG", size: "2048x2048" },
        { b64_json: "SMALL", size: "1024x1024" },
      ],
      usage: { generated_images: 2 },
    })));
    await expect(generateImage({ ...request, model: "modelark/dola-seedream-5-0-pro-260628" })).resolves.toEqual({
      data: [
        { b64_json: "BIG", media_type: "image/jpeg" },
        { b64_json: "SMALL", media_type: "image/jpeg" },
      ],
      usage: { cost: 0.135 },
    });
  });

  it("bills the reported image count at the first image's price when Ark returns fewer images", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      data: [
        { b64_json: "BIG", size: "2048x2048" },
        { b64_json: "SMALL", size: "1024x1024" },
      ],
      usage: { generated_images: 3 },
    })));
    await expect(generateImage({ ...request, model: "modelark/dola-seedream-5-0-pro-260628" })).resolves.toMatchObject({
      usage: { cost: 0.27 },
    });
  });

  it("rejects a batch when any image is missing its payload", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      data: [{ b64_json: "BIG", size: "1024x1024" }, { size: "1024x1024" }],
      usage: { generated_images: 2 },
    })));
    await expect(generateImage(request)).rejects.toThrow("no image");
  });
});
