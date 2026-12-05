// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/openrouter", () => ({
  isConfigured: () => Boolean(process.env.OPENROUTER_API_KEY),
  fetchImageModelsRaw: vi.fn(),
}));
import { fetchImageModelsRaw } from "@/lib/openrouter";
import { ARK_IMAGE_MODELS, FALLBACK_IMAGE_MODELS } from "@/lib/imageModels";
import { GET } from "./route";

afterEach(() => vi.unstubAllEnvs());

describe("GET /api/image-models", () => {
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

  it("keeps Ark models after a usable live catalog, and beside fallbacks when nothing qualifies", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test");
    vi.stubEnv("ARK_API_KEY", "test");
    const live = {
      id: "google/gemini-3.1-flash-lite-image",
      name: "Google: Nano Banana",
      description: "Fast composites.",
      architecture: { input_modalities: ["image"] },
      supported_parameters: { input_references: { max: 14 } },
    };
    vi.mocked(fetchImageModelsRaw).mockResolvedValue({ data: [live] });

    const listed = await (await GET()).json();
    expect(listed.live).toBe(true);
    expect(listed.models.map((m: { id: string }) => m.id)).toEqual([
      live.id,
      ...ARK_IMAGE_MODELS.map((m) => m.id),
    ]);

    vi.mocked(fetchImageModelsRaw).mockResolvedValue({
      data: [{ id: "image/one-ref", name: "Image: One", architecture: { input_modalities: ["image"] }, supported_parameters: { input_references: { max: 1 } } }],
    });
    const filtered = await (await GET()).json();
    expect(filtered.live).toBe(false);
    expect(filtered.models.map((m: { id: string }) => m.id)).toEqual([
      ...FALLBACK_IMAGE_MODELS.map((m) => m.id),
      ...ARK_IMAGE_MODELS.map((m) => m.id),
    ]);
  });

  it("hides a non-Error catalog failure behind the generic warning", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test");
    vi.stubEnv("ARK_API_KEY", "");
    vi.mocked(fetchImageModelsRaw).mockRejectedValue("upstream body sk-sentinel");

    const body = await (await GET()).json();

    expect(body.live).toBe(false);
    expect(body.warning).toBe("Failed to reach OpenRouter");
    expect(JSON.stringify(body)).not.toContain("sk-sentinel");
    expect(body.models.some((m: { id: string }) => m.id === "google/gemini-3.1-flash-lite-image")).toBe(true);
  });
});
