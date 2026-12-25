// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/openrouter", () => ({
  isConfigured: () => Boolean(process.env.OPENROUTER_API_KEY),
  fetchImageModelsRaw: vi.fn(),
}));
import { ARK_IMAGE_MODELS, FALLBACK_IMAGE_MODELS } from "@/lib/imageModels";
import { fetchImageModelsRaw } from "@/lib/openrouter";
import type { ImageModel } from "@/lib/types";
import { GET } from "./route";

afterEach(() => vi.unstubAllEnvs());

const raw = (id: string, input_modalities: string[], max?: number) => ({
  id,
  name: `Lab: ${id}`,
  architecture: { input_modalities },
  supported_parameters: max === undefined ? {} : { input_references: { max } },
});
const ids = (models: ImageModel[]) => models.map((m) => m.id);

describe("GET /api/image-models", () => {
  it("offers only live models that can take a stage photo and a cast member, then Ark models", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test");
    vi.stubEnv("ARK_API_KEY", "test");
    vi.mocked(fetchImageModelsRaw).mockResolvedValue({
      data: [
        raw("text/only", ["text"], 10),
        raw("image/one-reference", ["text", "image"], 1),
        raw("image/no-limit-given", ["image"]),
        raw("image/two-references", ["text", "image"], 2),
      ],
    });
    const body = await (await GET()).json();
    expect(body.live).toBe(true);
    expect(ids(body.models)).toEqual(["image/two-references", ...ids(ARK_IMAGE_MODELS)]);
  });

  it("falls back to the built-in list when the live one fails or has nothing usable", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test");
    vi.stubEnv("ARK_API_KEY", "");
    vi.mocked(fetchImageModelsRaw).mockResolvedValue({ data: [raw("text/only", ["text"], 10)] });
    const empty = await (await GET()).json();
    expect(empty.live).toBe(false);
    expect(ids(empty.models)).toEqual(ids(FALLBACK_IMAGE_MODELS));

    vi.mocked(fetchImageModelsRaw).mockRejectedValue(new Error("OpenRouter list image models failed (503)"));
    const failed = await (await GET()).json();
    expect(failed).toMatchObject({ live: false, warning: expect.stringContaining("503") });
    expect(ids(failed.models)).toEqual(ids(FALLBACK_IMAGE_MODELS));
  });

  it("lists Ark models beside fallbacks only when configured", async () => {
    vi.stubEnv("ARK_API_KEY", "test");
    const configured = await GET();
    const withArk = (await configured.json()).models;
    expect(withArk.some((m: { id: string }) => m.id === "modelark/seedream-4-5-251128")).toBe(true);
    expect(withArk.some((m: { id: string }) => m.id === "google/gemini-3.1-flash-lite-image")).toBe(true);

    vi.stubEnv("ARK_API_KEY", "");
    const unconfigured = await GET();
    expect((await unconfigured.json()).models.some((m: { id: string }) => m.id.startsWith("modelark/"))).toBe(false);
  });
});
