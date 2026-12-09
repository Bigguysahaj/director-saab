// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/openrouter", () => ({ fetchVideoContent: vi.fn() }));

import { fetchVideoContent } from "@/lib/openrouter";
import { GET } from "./route";

afterEach(() => vi.clearAllMocks());

function get(id: string, query = "") {
  return GET(new Request(`http://localhost/api/generate/${encodeURIComponent(id)}/content${query}`), {
    params: Promise.resolve({ id }),
  });
}

describe("GET /api/generate/[id]/content", () => {
  it("uses video/mp4 when the provider omits a content type, and forwards a later clip index", async () => {
    vi.mocked(fetchVideoContent).mockResolvedValue(new Response(new Uint8Array([1, 2, 3])));
    const res = await get("job-1", "?index=2");
    expect(fetchVideoContent).toHaveBeenCalledWith("job-1", 2);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("video/mp4");
    expect(Array.from(new Uint8Array(await res.arrayBuffer()))).toEqual([1, 2, 3]);
  });

  it("keeps an upstream content type and passes a slash-bearing job id through unchanged", async () => {
    vi.mocked(fetchVideoContent).mockResolvedValue(
      new Response(new Uint8Array([9]), { headers: { "content-type": "video/webm" } }),
    );
    const res = await get("job/1 a");
    expect(fetchVideoContent).toHaveBeenCalledWith("job/1 a", 0);
    expect(res.headers.get("Content-Type")).toBe("video/webm");
    expect(Array.from(new Uint8Array(await res.arrayBuffer()))).toEqual([9]);
  });

  it("does not treat a non-numeric index as the first clip", async () => {
    vi.mocked(fetchVideoContent).mockResolvedValue(new Response(new Uint8Array([4])));
    await get("job-1", "?index=nope");
    expect(fetchVideoContent).toHaveBeenCalledWith("job-1", Number.NaN);
  });

  it("hides a non-Error provider failure", async () => {
    vi.mocked(fetchVideoContent).mockRejectedValue("sk-secret");
    const res = await get("job-1");
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "Content fetch failed" });
  });
});
