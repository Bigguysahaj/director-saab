import { after, NextResponse } from "next/server";
import { contentType } from "@/lib/dataUrl";
import { fetchVideoContent } from "@/lib/openrouter";
import { mediaStore } from "@/lib/mediaStore";
import { readTakeOutput, recordTakeResult } from "@/lib/takeLog";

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
  if (saved && "url" in saved) return NextResponse.redirect(saved.url, 302);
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
    // The copy to R2 normally runs after the last poll. If the server stopped
    // before it finished, this is the next chance to make it.
    if (index === 0 && mediaStore().r2) {
      after(async () => {
        try {
          await recordTakeResult(id, { status: "completed" }, () => fetchVideoContent(id, 0));
        } catch (err) {
          // Takes from before logging existed have no record; that's fine.
          if ((err as NodeJS.ErrnoException).code !== "ENOENT") console.error(`Couldn't save the video for take ${id}:`, err);
        }
      });
    }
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
