export type CastMemberShot = { image: string; cost: number; model?: string };

export type CastMember = {
  id: string;
  name: string;
  photo: string; // URL: /api/cast/[id]/file/[filename], or a public R2 link; "" if none
  shots: Record<string, CastMemberShot>; // shotId -> generated result
  stageColor: string | null; // hex of the mannequin this member is currently assigned to on /stage, if any (see CastPanel.tsx)
  sheet: string; // ready-made character sheet URL, "" if none
  closeup: string; // optional close-up detail sheet URL, "" if none
  candidates: string[]; // alternate sheet URLs kept from edits
};

/**
 * Cast roster lives on disk (see src/lib/castStore.ts), served through
 * /api/cast — not in the browser at all, so reference photos and generated
 * shots don't bloat localStorage/IndexedDB and are easy to inspect/back up
 * directly as files.
 */

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error("Could not read blob"));
    reader.readAsDataURL(blob);
  });
}

// Cast images are URLs, not data URLs — but the image-gen routes forward them
// straight to the provider as input_references, which needs either a data URL
// or a publicly reachable one. An image in R2 already has a public https link,
// so it goes as-is; one served from this app's disk is re-fetched as a data URL.
export async function urlToDataUrl(url: string): Promise<string> {
  if (url.startsWith("https://")) return url;
  const res = await fetch(url);
  if (!res.ok) throw new Error("Couldn't load that image.");
  return blobToDataUrl(await res.blob());
}

export async function loadCast(projectId?: string): Promise<CastMember[]> {
  const res = await fetch(projectId ? `/api/cast?project=${encodeURIComponent(projectId)}` : "/api/cast");
  if (!res.ok) {
    if (!projectId) return [];
    throw new Error("Failed to load cast");
  }
  return res.json();
}

export async function createMember(name: string, projectId?: string): Promise<CastMember> {
  const res = await fetch(projectId ? `/api/cast?project=${encodeURIComponent(projectId)}` : "/api/cast", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  if (!res.ok) throw new Error("Failed to create cast member");
  return res.json();
}

export async function updateMember(
  id: string,
  patch: {
    name?: string;
    photo?: string;
    shots?: Record<string, CastMemberShot>;
    stageColor?: string | null;
    sheet?: string; // data URL
    closeup?: string; // data URL
    addCandidate?: string; // data URL
    promoteCandidate?: string; // candidate filename
    deleteCandidate?: string; // candidate filename
  },
  projectId?: string,
): Promise<CastMember> {
  const res = await fetch(`/api/cast/${id}${projectId ? `?project=${encodeURIComponent(projectId)}` : ""}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error("Failed to update cast member");
  return res.json();
}

export async function deleteMember(id: string, projectId?: string): Promise<void> {
  await fetch(`/api/cast/${id}${projectId ? `?project=${encodeURIComponent(projectId)}` : ""}`, { method: "DELETE" });
}

export async function transferMember(sourceProjectId: string, id: string, targetProjectId: string, mode: "copy" | "move"): Promise<CastMember> {
  const res = await fetch(`/api/cast/${encodeURIComponent(id)}?project=${encodeURIComponent(sourceProjectId)}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ targetProjectId, mode }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Failed to transfer cast");
  return data;
}
