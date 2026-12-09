// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/openrouter", () => ({
  isConfigured: () => Boolean(process.env.OPENROUTER_API_KEY),
  fetchImageModelsRaw: vi.fn(),
}));

import { fetchImageModelsRaw } from "@/lib/openrouter";
import { ARK_IMAGE_MODELS, DEFAULT_IMAGE_MODEL_ID, FALLBACK_IMAGE_MODELS } from "@/lib/imageModels";
import { GET } from "./route";

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

function raw(id: string, modalities?: string[], max?: number) {
  return {
    id,
    name: `Lab: ${id || "nameless"}`,
    ...(modalities ? { architecture: { input_modalities: modalities } } : {}),
    supported_parameters: max === undefined ? {} : { input_references: { max } },
  };
}

describe("GET /api/image-models live catalog", () => {
  it("keeps only image models that can hold a stage photo plus one cast reference", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test");
    vi.stubEnv("ARK_API_KEY", "");
    vi.mocked(fetchImageModelsRaw).mockResolvedValue({
      data: [
        raw("text/only", ["text"], 10),
        raw("image/one-slot", ["text", "image"], 1),
        raw("image/exactly-two", ["image", "text"], 2),
        raw("", ["image"], 14),
        raw("image/no-architecture", undefined, 8),
        raw("image/no-cap", ["image"]),
      ],
    });

    const body = await (await GET()).json();
    expect(body.live).toBe(true);
    expect(body.default).toBe(DEFAULT_IMAGE_MODEL_ID);
    expect(body.models).toEqual([
      expect.objectContaining({ id: "image/exactly-two", maxInputReferences: 2 }),
    ]);
    for (const fallback of FALLBACK_IMAGE_MODELS) {
      expect(body.models.some((m: { id: string }) => m.id === fallback.id)).toBe(false);
    }
  });

  it("appends Ark models after that filtered catalog, and still drops a one-reference sibling", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test");
    vi.stubEnv("ARK_API_KEY", "test");
    vi.mocked(fetchImageModelsRaw).mockResolvedValue({
      data: [raw("image/exactly-two", ["image"], 2), raw("image/one-slot", ["image"], 1)],
    });

    const body = await (await GET()).json();
    expect(body.live).toBe(true);
    expect(body.models.map((m: { id: string }) => m.id)).toEqual([
      "image/exactly-two",
      ...ARK_IMAGE_MODELS.map((m) => m.id),
    ]);
  });
});
