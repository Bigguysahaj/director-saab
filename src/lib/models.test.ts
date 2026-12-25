import { describe, expect, it } from "vitest";
import { normalizeModel, tokenRates } from "./models";

describe("normalizeModel video reference support", () => {
  it.each([
    ["bytedance/seedance-2.0", true],
    ["minimax/hailuo-3", true],
    ["minimax/hailuo-3-max", false],
    ["bytedance/seedance-1-5-pro", false],
  ])("%s -> %s", (id, expected) => {
    expect(normalizeModel({ id }).supports_video_reference).toBe(expected);
  });
});

describe("normalizeModel catalog fields", () => {
  it("trusts the catalog's reference types over the model id, even an empty list", () => {
    const supports = (id: string, supported_input_reference_types: string[]) =>
      normalizeModel({ id, supported_input_reference_types }).supports_video_reference;
    expect(supports("minimax/hailuo-3-max", ["image", "video"])).toBe(true);
    expect(supports("bytedance/seedance-2.0", ["image"])).toBe(false);
    expect(supports("bytedance/seedance-2.0", [])).toBe(false);
  });

  it("reads support from either a flag or a list, and an empty list as no", () => {
    expect(normalizeModel({
      id: "example/clip",
      supports_generate_audio: true,
      supported_frame_images: ["first_frame"],
      supported_input_references: [],
      supports_seed: false,
    })).toMatchObject({ supports_audio: true, supports_frame_images: true, supports_input_references: false, supports_seed: false });
  });

  it("shows the cheapest per-second price in dollars, reading cents_ keys as cents", () => {
    const model = normalizeModel({
      id: "example/new-video",
      pricing_skus: { cents_per_second: "15", output_per_second: "0.5", per_megapixel_second: "0.001", video_tokens: "0.0000035" },
    });
    expect(model.price_per_second).toBe(0.15);
  });
});

describe("normalizeModel token rates", () => {
  // SKU names as the live OpenRouter catalog returned them on 2026-11-16.
  it("splits the plain rate from the video-input rate", () => {
    const model = normalizeModel({
      id: "bytedance/seedance-2.0-mini",
      pricing_skus: { video_tokens: "0.0000035", video_tokens_without_audio: "0.0000035", video_tokens_with_video_input: "0.0000021" },
    });
    expect(model.token_rate).toBe(0.0000035);
    expect(model.video_input_token_rate).toBe(0.0000021);
  });

  it("reads a per-million rate as dollars per million tokens", () => {
    const model = normalizeModel({
      id: "bytedance/seedance-2.0-mini",
      pricing_skus: { video_tokens_per_million: "3.5", video_tokens_with_video_input: "2.1" },
    });
    expect(model.token_rate).toBeCloseTo(0.0000035, 12);
    expect(model.video_input_token_rate).toBeCloseTo(0.0000021, 12);
  });

  it("leaves the rate unknown, not free, when the catalog's price is zero, negative or not a number", () => {
    for (const price of ["0", "-0.0001", "nope"]) {
      const model = normalizeModel({ id: "bytedance/seedance-2.0-mini", pricing_skus: { video_tokens: price } });
      expect(tokenRates(model, "720p").rate, price).toBeUndefined();
    }
  });

  // Live seedance-2.0 SKUs: 4K is cheaper per token than the base rate, 1080p dearer.
  const tiered = {
    id: "bytedance/seedance-2.0",
    pricing_skus: {
      video_tokens: "0.000007",
      video_tokens_4k: "0.000004",
      video_tokens_1080p: "0.0000077",
      video_tokens_with_video_input: "0.0000043",
      video_tokens_4k_with_video_input: "0.0000024",
      video_tokens_1080p_with_video_input: "0.0000047",
    },
  };

  it("uses the base rate, not a cheaper resolution tier", () => {
    const model = normalizeModel(tiered);
    expect(model.token_rate).toBe(0.000007);
    expect(model.video_input_token_rate).toBe(0.0000043);
  });

  it("1080p and 4K use their own rates", () => {
    const model = normalizeModel(tiered);
    expect(tokenRates(model, "1080p")).toEqual({ rate: 0.0000077, videoInputRate: 0.0000047 });
    expect(tokenRates(model, "4K")).toEqual({ rate: 0.000004, videoInputRate: 0.0000024 });
    for (const resolution of ["480p", "720p", undefined]) {
      expect(tokenRates(model, resolution)).toEqual({ rate: 0.000007, videoInputRate: 0.0000043 });
    }
  });
});
