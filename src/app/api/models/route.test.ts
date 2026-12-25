// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/openrouter", () => ({
  isConfigured: () => Boolean(process.env.OPENROUTER_API_KEY),
  fetchVideoModelsRaw: vi.fn(),
}));

import { FALLBACK_MODELS } from "@/lib/models";
import { fetchVideoModelsRaw } from "@/lib/openrouter";
import { GET } from "./route";

beforeEach(() => vi.stubEnv("OPENROUTER_API_KEY", "test"));
afterEach(() => vi.unstubAllEnvs());

describe("GET /api/models", () => {
  it("lists live models with their token rates and drops entries with no id", async () => {
    vi.mocked(fetchVideoModelsRaw).mockResolvedValue({
      data: [
        { name: "no id" },
        {
          id: "bytedance/seedance-2.0",
          pricing_skus: { video_tokens: "0.000007", video_tokens_with_video_input: "0.0000043", video_tokens_1080p: "0.0000077" },
        },
      ],
    });
    const body = await (await GET()).json();
    expect(body.live).toBe(true);
    expect(body.models).toHaveLength(1);
    expect(body.models[0]).toMatchObject({
      id: "bytedance/seedance-2.0",
      token_rate: 0.000007,
      video_input_token_rate: 0.0000043,
      tier_token_rates: { "1080p": { token_rate: 0.0000077 } },
    });
  });

  it("serves the built-in list when the key is missing or the live list is empty or fails", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "");
    expect(await (await GET()).json()).toEqual({ models: FALLBACK_MODELS, live: false });
    expect(fetchVideoModelsRaw).not.toHaveBeenCalled();

    vi.stubEnv("OPENROUTER_API_KEY", "test");
    vi.mocked(fetchVideoModelsRaw).mockResolvedValue({ data: [] });
    expect(await (await GET()).json()).toEqual({ models: FALLBACK_MODELS, live: false });

    vi.mocked(fetchVideoModelsRaw).mockRejectedValue(new Error("OpenRouter list models failed (503)"));
    expect(await (await GET()).json()).toEqual({
      models: FALLBACK_MODELS,
      live: false,
      warning: "OpenRouter list models failed (503)",
    });
  });
});
