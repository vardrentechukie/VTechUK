import "server-only";
import { createReadStream } from "node:fs";
import { copyFile, mkdir, rm, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import type { Readable } from "node:stream";
import { Storage } from "@google-cloud/storage";
import { matchesDeclaredType } from "@/domain/file-signature";

/**
 * Files go from the device straight to an intake bucket through a short-lived signed address, are checked there, and only then copied into the
 * evidence or documents bucket. Intake empties itself after a day. STORAGE=local uses a folder instead, for development and tests. Cloud Run ignores it.
 */
export type Bucket = "intake" | "evidence" | "documents";
const bucketName = (b: Bucket) => ({ intake: process.env.INTAKE_BUCKET, evidence: process.env.EVIDENCE_BUCKET, documents: process.env.DOCUMENTS_BUCKET })[b];
export const localFiles = () => process.env.STORAGE === "local" && !process.env.K_SERVICE;
export const localPath = (b: Bucket, key: string) => {
  const root = path.resolve(process.env.LOCAL_FILES ?? ".local-files", b);
  const full = path.resolve(root, key);
  if (!full.startsWith(root + path.sep)) throw new Error("bad key");
  return full;
};
let client: Storage | undefined;
const file = (b: Bucket, key: string) => {
  const name = bucketName(b);
  if (!name) throw new Error(`the ${b} bucket is not configured`);
  return (client ??= new Storage()).bucket(name).file(key);
};

export const maxBytes = 500 * 1024 * 1024;
export const acceptedTypes = ["image/jpeg", "image/png", "image/webp", "application/pdf", "video/mp4", "video/quicktime", "video/webm", "audio/mpeg", "audio/wav", "audio/webm", "audio/ogg", "text/plain"] as const;
export const documentTypes = ["application/pdf", "text/plain", "image/png", "image/jpeg"] as const;

export type UploadTarget = { url: string; headers: Record<string, string> };
export async function uploadTarget(key: string, mime: string, size: number, localUrl: string): Promise<UploadTarget> {
  if (localFiles()) return { url: localUrl, headers: { "content-type": mime } };
  const extensionHeaders = { "x-goog-if-generation-match": "0", "x-goog-content-length-range": `${size},${size}` };
  const [url] = await file("intake", key).getSignedUrl({ version: "v4", action: "write", expires: Date.now() + 15 * 60_000, contentType: mime, extensionHeaders });
  return { url, headers: { "content-type": mime, ...extensionHeaders } };
}
export function readFile(b: Bucket, key: string): Readable {
  return localFiles() ? createReadStream(localPath(b, key)) : file(b, key).createReadStream({ validation: "crc32c" });
}
export async function fingerprint(b: Bucket, key: string): Promise<{ sha256: string; size: number; head: Uint8Array }> {
  const hash = createHash("sha256");
  let size = 0;
  let head = Buffer.alloc(0);
  for await (const chunk of readFile(b, key)) {
    hash.update(chunk);
    size += chunk.length;
    if (head.length < 4096) head = Buffer.concat([head, chunk]).subarray(0, 4096);
  }
  return { sha256: hash.digest("hex"), size, head };
}

/** Checks an uploaded file against what the device said it was, then files it. Returns why it was refused, or null. */
export async function acceptUpload(key: string, into: "evidence" | "documents", claim: { sha256: string; size: number; mime: string }): Promise<string | null> {
  let seen;
  try {
    seen = await fingerprint("intake", key);
  } catch (error) {
    const code = (error as { code?: string | number }).code;
    if (code === "ENOENT" || code === 404) return "The file did not arrive";
    throw error;
  }
  // The first 4 KB may cut a character in half, which is not a fault in the file.
  const head = claim.mime === "text/plain" && seen.size > 4096 ? seen.head.subarray(0, seen.head.lastIndexOf(10) + 1) : seen.head;
  if (seen.size !== claim.size || seen.sha256 !== claim.sha256) return "The file that arrived is not the file that was sent";
  if (!matchesDeclaredType(head, claim.mime)) return "The file is not the type it says it is";
  if (localFiles()) {
    await mkdir(path.dirname(localPath(into, key)), { recursive: true });
    await copyFile(localPath("intake", key), localPath(into, key));
    await rm(localPath("intake", key), { force: true });
  } else {
    // Copies the exact version that was hashed, and never over an existing object.
    const source = file("intake", key);
    await source.copy(file(into, key), { preconditionOpts: { ifGenerationMatch: 0 } }).catch((error: { code?: number }) => { if (error.code !== 412) throw error; });
    if ((await fingerprint(into, key)).sha256 !== claim.sha256) throw new Error("stored file does not match its fingerprint");
  }
  return null;
}
export const stored = async (b: Bucket, key: string) => (localFiles() ? stat(localPath(b, key)).then(() => true, () => false) : file(b, key).exists().then(([x]) => x));
