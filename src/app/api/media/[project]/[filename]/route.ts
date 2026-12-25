import { NextResponse } from "next/server";
import { contentType } from "@/lib/dataUrl";
import { readMediaFile } from "@/lib/mediaReference";
import { MEDIA_FILE_RE, mediaStore, PROJECT_RE, r2Url } from "@/lib/mediaStore";

// Public on purpose: OpenRouter fetches take references from here. Names are
// random UUIDs, so only someone handed a URL can read a file.
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ project: string; filename: string }> }
) {
  const { project, filename } = await params;
  if (!PROJECT_RE.test(project) || !MEDIA_FILE_RE.test(filename)) {
    return NextResponse.json({ error: "Invalid filename" }, { status: 400 });
  }
  try {
    const buffer = await readMediaFile(project, filename);
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": contentType(filename),
        "Cache-Control": "public, max-age=86400, immutable",
      },
    });
  } catch {
    // Not on disk, so with R2 set it's there under the same project and name.
    if (mediaStore().r2) return NextResponse.redirect(r2Url(`${project}/${filename}`), 302);
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
}
