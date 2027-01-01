"use client";
// Loaded with the page, not on demand, so files can be fingerprinted without signal.
import { sha256 as hasher } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

export type Reply<T = Record<string, unknown>> = { ok: true; data: T } | { ok: false; status: number; error: string; code?: string; issues?: { path: string; message: string }[]; conflicts?: { rule: string; message: string; blocking: boolean }[] };
/** Sends one change. status 0 means the request never got an answer, so it is safe to try again later. */
export async function post<T = Record<string, unknown>>(url: string, body: unknown, method = "POST"): Promise<Reply<T>> {
  let response: Response;
  try {
    response = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  } catch {
    return { ok: false, status: 0, error: "No connection. Check your signal and try again." };
  }
  const data = await response.json().catch(() => null);
  if (response.ok && data) return { ok: true, data: data as T };
  return { ok: false, status: response.status, error: data?.error ?? "Something went wrong. Try again.", code: data?.code, issues: data?.issues, conflicts: data?.conflicts };
}
export const act = <T = Record<string, unknown>>(name: string, input: unknown) => post<T>(`/api/act/${name}`, input);

export async function sha256(file: Blob): Promise<string> {
  const hash = hasher.create();
  const reader = file.stream().getReader();
  for (let r = await reader.read(); !r.done; r = await reader.read()) hash.update(r.value);
  return bytesToHex(hash.digest());
}
export type Sending = { id: string; filename: string; mime: string; size: number; sha256: string };
/** Declares a file, sends it straight to storage, then asks the server to check it against the fingerprint. */
export async function sendFile(kind: "evidence" | "document" | "attachment" | "vetting", target: string, file: Blob, meta: Sending, parentId?: string): Promise<Reply> {
  // For vetting files, parentId carries the kind of document.
  const begun = await act<{ done?: boolean; upload?: { url: string; headers: Record<string, string> } }>(kind === "attachment" ? "chat.file" : kind === "vetting" ? "vetting.file" : `${kind}.begin`, { ...meta, ...(kind === "evidence" ? { recordId: target, parentId } : kind === "attachment" ? { channelId: target } : kind === "vetting" ? { personId: target, docType: parentId } : { documentId: target }) });
  if (!begun.ok) return begun;
  if (begun.data.upload) {
    try {
      const put = await fetch(begun.data.upload.url, { method: "PUT", headers: begun.data.upload.headers, body: file });
      // 412: an earlier try already delivered it.
      if (!put.ok && put.status !== 412) return { ok: false, status: put.status === 403 ? 0 : put.status, error: "The file did not send. Try again." };
    } catch {
      return { ok: false, status: 0, error: "The connection dropped while sending the file." };
    }
  }
  return post("/api/files/upload", { id: meta.id, kind });
}
export const mimeOf = (file: File) => file.type.split(";")[0] || ({ pdf: "application/pdf", txt: "text/plain", mov: "video/quicktime", mp4: "video/mp4" } as Record<string, string>)[file.name.split(".").pop()?.toLowerCase() ?? ""] || "application/octet-stream";
