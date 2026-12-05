// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/openrouter", () => ({
  isConfigured: () => Boolean(process.env.OPENROUTER_API_KEY),
  fetchVideoModelsRaw: vi.fn(),
}));

import { fetchVideoModelsRaw } from "@/lib/openrouter";
import { FALLBACK_MODELS } from "@/lib/models";
import { GET } from "./route";

afterEach(() => vi.unstubAllEnvs());

const fallbackIds = FALLBACK_MODELS.map((model) => model.id);

describe("GET /api/models", () => {
  it("serves the built-in list when the live catalog is empty or unusable", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test");
    for (const data of [[], [{}], null]) {
      vi.mocked(fetchVideoModelsRaw).mockResolvedValue({ data });
      const body = await (await GET()).json();
      expect(body.live, JSON.stringify(data)).toBe(false);
      expect(body.warning).toBeUndefined();
      expect(body.models.map((model: { id: string }) => model.id)).toEqual(fallbackIds);
    }
  });

  it("hides a non-Error catalog failure behind the generic warning", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test");
    vi.mocked(fetchVideoModelsRaw).mockRejectedValue("upstream body sk-sentinel");

    const body = await (await GET()).json();

    expect(body.live).toBe(false);
    expect(body.warning).toBe("Failed to reach OpenRouter");
    expect(JSON.stringify(body)).not.toContain("sk-sentinel");
    expect(body.models.map((model: { id: string }) => model.id)).toEqual(fallbackIds);
  });
});
