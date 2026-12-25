import "server-only";
import { mkdir, readdir, rm, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { AwsClient } from "aws4fetch";
import { dataRoot } from "./dataRoot";

export class MediaConfigError extends Error {}

export const PROJECT_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const MEDIA_FILE_RE = /^[0-9a-f-]{36}\.[a-z0-9]+$/;

function validateProject(project: string): void {
  if (!PROJECT_RE.test(project)) throw new Error(`Invalid media project: ${project}`);
}

// Everything but take references lives one folder deeper, by what it belongs to:
// <project>/cast/<memberId>/…, <project>/screen-test/…, <project>/takes/<jobId>/….
const FOLDER_KEY_RE = /^(?:cast\/[\w-]+|screen-test|takes\/[\w-]+)\/[A-Za-z0-9][\w.-]*$/;

function validateKey(key: string): void {
  const [project, ...rest] = key.split("/");
  validateProject(project);
  const name = rest.join("/");
  if (!MEDIA_FILE_RE.test(name) && !FOLDER_KEY_RE.test(name)) throw new Error(`Invalid media key: ${key}`);
}

/**
 * Records hold a bare filename for media on disk and an R2 key for media in
 * R2. Only keys have a slash, so old records keep working once R2 is set.
 */
export function isR2Key(file: string): boolean {
  return file.includes("/");
}

function httpsBase(value: string, message: string): string {
  const base = value.replace(/\/+$/, "");
  try {
    if (new URL(base).protocol === "https:") return base;
  } catch {}
  throw new MediaConfigError(message);
}

/** The public link to an R2 key. */
export function r2Url(key: string): string {
  return `${httpsBase(process.env.R2_PUBLIC_BASE_URL ?? "", "R2_PUBLIC_BASE_URL must be a public https URL.")}/${key}`;
}

export function mediaDir(): string {
  return path.join(dataRoot(), "media");
}

export function mediaStore() {
  const names = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_PUBLIC_BASE_URL"] as const;
  const missing = names.filter((name) => !process.env[name]);
  if (missing.length > 0 && missing.length < names.length) {
    throw new MediaConfigError(`Missing R2 configuration: ${missing.join(", ")}`);
  }
  const r2 = missing.length === 0;
  const base = r2 ? httpsBase(process.env.R2_PUBLIC_BASE_URL!, "R2_PUBLIC_BASE_URL must be a public https URL.") : "";
  const endpoint = `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${process.env.R2_BUCKET}`;
  const client = r2 ? new AwsClient({
    accessKeyId: process.env.R2_ACCESS_KEY_ID!,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
    service: "s3",
    region: "auto",
  }) : null;
  const dir = mediaDir();

  async function fetchR2(op: string, url: string, init: RequestInit): Promise<Response> {
    const res = await client!.fetch(url, init);
    if (!res.ok) throw new Error(`R2 ${op} failed (${res.status}): ${await res.text()}`);
    return res;
  }

  async function putR2(key: string, bytes: Buffer | Uint8Array, mime: string): Promise<void> {
    // aws4fetch re-wraps the body as a stream, so without an explicit length the
    // upload goes chunked and R2 rejects it (411 MissingContentLength).
    await fetchR2("put", `${endpoint}/${key}`, {
      method: "PUT", body: new Uint8Array(bytes),
      headers: { "Content-Type": mime, "Content-Length": String(bytes.byteLength) },
    });
  }

  function requireR2(): void {
    if (!r2) throw new MediaConfigError("This file is in R2, but the R2_* variables aren't set.");
  }

  const store = {
    /** Whether media goes to R2 rather than local disk. */
    r2,
    /** Saves one file in R2 under its full key. Without R2, callers write to disk themselves. */
    async putKey(key: string, bytes: Buffer | Uint8Array, mime: string): Promise<string> {
      requireR2();
      validateKey(key);
      await putR2(key, bytes, mime);
      return key;
    },
    async copy(from: string, to: string): Promise<void> {
      requireR2();
      validateKey(from);
      validateKey(to);
      await fetchR2("copy", `${endpoint}/${to}`, {
        method: "PUT", headers: { "x-amz-copy-source": `/${process.env.R2_BUCKET}/${from}` },
      });
    },
    async put(project: string, name: string, bytes: Buffer | Uint8Array, mime: string): Promise<{ key: string; url: string }> {
      validateProject(project);
      if (!MEDIA_FILE_RE.test(name)) throw new Error(`Invalid media name: ${name}`);
      const key = `${project}/${name}`;
      if (r2) {
        await putR2(key, bytes, mime);
        return { key, url: `${base}/${key}` };
      }
      const localBase = httpsBase(process.env.PUBLIC_MEDIA_BASE_URL ?? "",
        "PUBLIC_MEDIA_BASE_URL must be a public https URL, or configure R2_* storage, to send reference media; OpenRouter only accepts https URLs.");
      await mkdir(path.join(dir, project), { recursive: true });
      await writeFile(path.join(dir, key), bytes);
      return { key, url: `${localBase}/api/media/${key}` };
    },
    async list(project: string): Promise<string[]> {
      validateProject(project);
      if (!r2) {
        const entries = await readdir(path.join(dir, project)).catch((err: NodeJS.ErrnoException) => {
          if (err.code === "ENOENT") return [];
          throw err;
        });
        return entries.filter((name) => MEDIA_FILE_RE.test(name)).map((name) => `${project}/${name}`);
      }
      const keys: string[] = [];
      let token: string | undefined;
      do {
        const url = new URL(endpoint);
        url.searchParams.set("list-type", "2");
        url.searchParams.set("prefix", `${project}/`);
        if (token) url.searchParams.set("continuation-token", token);
        const xml = await (await fetchR2("list", url.toString(), { method: "GET" })).text();
        for (const match of xml.matchAll(/<Key>([\s\S]*?)<\/Key>/g)) {
          if (!match[1].startsWith(`${project}/`)) continue;
          try {
            validateKey(match[1]);
          } catch {
            continue;
          }
          keys.push(match[1]);
        }
        token = undefined;
        if (/<IsTruncated>\s*true\s*<\/IsTruncated>/.test(xml)) {
          token = /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml)?.[1]
            .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
          if (!token) throw new Error("R2 list missing continuation token");
        }
      } while (token);
      return keys;
    },
    async delete(key: string): Promise<void> {
      validateKey(key);
      if (r2) {
        await fetchR2("delete", `${endpoint}/${key}`, { method: "DELETE" });
      } else {
        await unlink(path.join(dir, key)).catch((err: NodeJS.ErrnoException) => {
          if (err.code !== "ENOENT") throw err;
        });
      }
    },
    async deleteAll(project: string): Promise<void> {
      validateProject(project);
      if (r2) {
        for (const key of await store.list(project)) await store.delete(key);
      } else {
        await rm(path.join(dir, project), { recursive: true, force: true });
      }
    },
  };
  return store;
}
