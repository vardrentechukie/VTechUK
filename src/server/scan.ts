import "server-only";
import type { PoolClient } from "pg";
import { GoogleAuth } from "google-auth-library";
import { readFile, type Bucket } from "./storage";

/**
 * Virus checking for chat attachments. A file is never offered to anyone but the person who sent it until a scanner has said it is clean.
 *
 * In production the scanner is a private Cloud Run service (infra/scanner) running ClamAV, reached with a Google identity token, so nothing
 * else can call it and the file never leaves the project. SCAN_URL names it. Without a scanner, files wait and the chat says so.
 *
 * Off Cloud Run, SCANNER=test stands in for it: it refuses the standard EICAR test file and passes everything else, so the tests can prove
 * a bad file is stopped. It is not a virus scanner.
 */
export type ScanResult = { clean: boolean; found: string };
const eicar = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";
const scanUrl = () => (process.env.SCAN_URL?.startsWith("https://") ? process.env.SCAN_URL : "");
export const scannerReady = () => Boolean(scanUrl()) || (process.env.SCANNER === "test" && !process.env.K_SERVICE);

let auth: GoogleAuth | undefined;
async function remote(url: string, bucket: Bucket, key: string): Promise<ScanResult> {
  const client = await (auth ??= new GoogleAuth()).getIdTokenClient(url);
  const headers = await client.getRequestHeaders(url);
  // Chat files are at most 25 MB, so the whole file is sent in one request with its length.
  const parts: Buffer[] = [];
  for await (const chunk of readFile(bucket, key)) parts.push(Buffer.from(chunk));
  const r = await fetch(`${url.replace(/\/$/, "")}/scan`, { method: "POST", headers: { ...Object.fromEntries(headers.entries()), "content-type": "application/octet-stream" }, body: new Uint8Array(Buffer.concat(parts)), signal: AbortSignal.timeout(120_000) });
  if (!r.ok) throw new Error(`scanner answered ${r.status}`);
  const j = (await r.json()) as { clean?: boolean; found?: string };
  if (typeof j.clean !== "boolean") throw new Error("scanner gave no verdict");
  return { clean: j.clean, found: j.found ?? "" };
}
async function test(bucket: Bucket, key: string): Promise<ScanResult> {
  let seen = "";
  for await (const chunk of readFile(bucket, key)) { seen = (seen + Buffer.from(chunk).toString("latin1")).slice(-200_000); if (seen.includes(eicar)) return { clean: false, found: "EICAR test file" }; }
  return { clean: true, found: "" };
}
/** Null when there is no scanner, or it could not be reached: the file keeps waiting and is tried again. */
export async function scan(bucket: Bucket, key: string): Promise<ScanResult | null> {
  try {
    if (scanUrl()) return await remote(scanUrl(), bucket, key);
    if (scannerReady()) return await test(bucket, key);
  } catch (error) {
    console.error("scan failed", (error as Error).message);
  }
  return null;
}
/** Records the verdict. A blocked file stays stored for the audit trail but can never be opened from the app. */
export async function settle(db: PoolClient, id: string, r: ScanResult | null): Promise<string> {
  if (!r) { await db.query("update message_files set scan_attempts = scan_attempts + 1 where id = $1", [id]); return "checking"; }
  const status = r.clean ? "clean" : "blocked";
  await db.query("update message_files set status = $2, scan_result = $3, scanned_at = now(), scan_attempts = scan_attempts + 1 where id = $1 and status = 'checking'", [id, status, r.found]);
  return status;
}
/** Every minute: anything still waiting, oldest first, giving up after a day of tries. */
export async function sweepScans(db: PoolClient): Promise<number> {
  if (!scannerReady()) return 0;
  const waiting = (await db.query("select id, object_key from message_files where status = 'checking' and created_at > now() - interval '1 day' order by created_at limit 20")).rows as { id: string; object_key: string }[];
  for (const f of waiting) await settle(db, f.id, await scan("documents", f.object_key));
  await db.query("update message_files set status = 'failed', scan_result = 'Could not be checked' where status = 'checking' and created_at <= now() - interval '1 day'");
  return waiting.length;
}
