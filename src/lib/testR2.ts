import { readdir } from "node:fs/promises";
import { vi } from "vitest";

/** Test helper: R2 env vars plus an in-memory bucket behind the aws4fetch mock. */
export const R2_PUBLIC = "https://media.example.com";
export const R2_ENDPOINT = "https://account.r2.cloudflarestorage.com/bucket";

export const bucket = new Map<string, string>();
export const calls: { method: string; key: string }[] = [];

export function useR2() {
  bucket.clear();
  calls.length = 0;
  vi.stubEnv("R2_ACCOUNT_ID", "account");
  vi.stubEnv("R2_ACCESS_KEY_ID", "access");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "secret");
  vi.stubEnv("R2_BUCKET", "bucket");
  vi.stubEnv("R2_PUBLIC_BASE_URL", R2_PUBLIC);
}

export const keysOf = (method: string) => calls.filter((c) => c.method === method).map((c) => c.key);

export class AwsClient {
  async fetch(url: string, init: RequestInit = {}) {
    const method = init.method ?? "GET";
    const key = String(url).slice(R2_ENDPOINT.length + 1);
    calls.push({ method, key });
    if (method === "PUT") {
      const from = new Headers(init.headers).get("x-amz-copy-source")?.replace(/^\/?bucket\//, "");
      if (from && !bucket.has(from)) return new Response("NoSuchKey", { status: 404 });
      bucket.set(key, from ? bucket.get(from)! : Buffer.from(init.body as Uint8Array).toString());
    } else if (method === "DELETE") {
      bucket.delete(key);
    } else {
      const prefix = new URL(url).searchParams.get("prefix") ?? "";
      const found = [...bucket.keys()].filter((k) => k.startsWith(prefix));
      return new Response(`<R><IsTruncated>false</IsTruncated>${found.map((k) => `<Key>${k}</Key>`).join("")}</R>`);
    }
    return new Response(null, { status: 200 });
  }
}

/** Every non-JSON file under `root`: media that should have gone to R2. */
export async function mediaOnDisk(root: string): Promise<string[]> {
  const files = await readdir(root, { recursive: true, withFileTypes: true });
  return files.filter((f) => f.isFile() && !f.name.endsWith(".json")).map((f) => f.name);
}
