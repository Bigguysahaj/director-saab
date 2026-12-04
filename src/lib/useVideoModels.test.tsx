import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useVideoModels } from "./useVideoModels";

afterEach(() => vi.unstubAllGlobals());

describe("useVideoModels", () => {
  it("publishes the live catalog", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ models: [{ id: "m" }], live: true })));
    const { result } = renderHook(() => useVideoModels());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.models).toEqual([{ id: "m" }]);
    expect(result.current.live).toBe(true);
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe("/api/models");
  });

  it("treats a missing catalog as empty and not live", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
    const { result } = renderHook(() => useVideoModels());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.models).toEqual([]);
    expect(result.current.live).toBe(false);
  });

  it("stops loading when the catalog request fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("offline");
    }));
    const { result } = renderHook(() => useVideoModels());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.models).toEqual([]);
    expect(result.current.live).toBe(false);
  });

  it("stops loading when the catalog body is not JSON", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 502 })));
    const { result } = renderHook(() => useVideoModels());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.models).toEqual([]);
    expect(result.current.live).toBe(false);
  });
});
