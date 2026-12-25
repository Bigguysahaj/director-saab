import { NextResponse } from "next/server";
import { contentType } from "@/lib/dataUrl";
import { fetchVideoContent } from "@/lib/openrouter";
import { readTakeOutput } from "@/lib/takeLog";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const rawIndex = new URL(req.url).searchParams.get("index") ?? "0";
  if (!/^\d+$/.test(rawIndex)) {
    return NextResponse.json({ error: "index must be a whole number, 0 or above" }, { status: 400 });
  }
  const index = Number(rawIndex);

  // The take log saves a job's first video, which outlives the upstream link.
  const saved = index === 0 ? await readTakeOutput(id) : null;
  if (saved) {
    return new NextResponse(new Uint8Array(saved.video), {
      headers: {
        "Content-Type": contentType(saved.filename),
        "Cache-Control": "private, max-age=3600",
      },
    });
  }

  try {
    const upstream = await fetchVideoContent(id, index);
    return new NextResponse(upstream.body, {
      headers: {
        "Content-Type": upstream.headers.get("content-type") ?? "video/mp4",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Content fetch failed" },
      { status: 502 }
    );
  }
}
