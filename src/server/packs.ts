import "server-only";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import type { PoolClient } from "pg";
import yazl from "yazl";
import { toCsv } from "@/domain/csv-out";
import { detailLines } from "@/domain/incident";
import { typeDef } from "@/domain/record-input";
import { addDays, fromLondon, localParts, whenText } from "@/domain/time";
import { inTenant, writeAudit } from "./action";
import { withTenant } from "./db";
import { HttpError } from "./errors";
import { notify, peopleCovering } from "./notify";
import { textPdf } from "./pdf";
import { need, type Principal } from "./principal";
import { loadRecord } from "./records";
import { readiness } from "./shifts";
import { fingerprint, readFile } from "./storage";

export const zipResponse = (zip: yazl.ZipFile, name: string) => { zip.end(); return new Response(Readable.toWeb(zip.outputStream as Readable) as ReadableStream, { headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${name}"`, "cache-control": "private, no-store" } }); };
export const safeName = (s: string) => s.replace(/[^\w.() -]+/g, "_").slice(0, 120);
const digest = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");

/** Everything held about one record, for police, insurers or solicitors: untouched originals, their fingerprints, and who has handled them. */
export async function evidenceBundle(p: Principal, recordId: string): Promise<Response> {
  need(p, "evidence.manage", "evidence");
  const d = await inTenant(p, async ({ db, audit }) => {
    const record = await loadRecord(db, p, recordId);
    const files = (await db.query("select e.*, u.display_name as who from evidence e join people u on u.id = e.uploaded_by where e.record_id = $1 and e.status = 'verified' order by e.created_at", [recordId])).rows;
    if (!files.length) throw new HttpError(409, "There is no evidence on this record yet");
    for (const f of files) await db.query("insert into custody_events (organisation_id, evidence_id, actor_id, action, detail) values ($1, $2, $3, 'Copied into a bundle', $4)", [p.organisationId, f.id, p.id, record.reference]);
    await audit("evidence.bundled", { type: "record", id: recordId }, { files: files.length });
    const custody = (await db.query("select c.*, u.display_name as who from custody_events c left join people u on u.id = c.actor_id where c.evidence_id = any($1::uuid[]) order by c.id", [files.map((f) => f.id)])).rows;
    const versions = (await db.query("select v.*, u.display_name as who from record_versions v left join people u on u.id = v.changed_by where v.record_id = $1 order by v.version", [recordId])).rows;
    return { record, files, custody, versions };
  });
  // Every file is read and checked before anything is handed over.
  for (const f of d.files) if ((await fingerprint("evidence", f.object_key)).sha256 !== f.sha256) throw new HttpError(409, `${f.filename} does not match its fingerprint. Do not use it until it has been investigated.`);
  const made = whenText(new Date()), footer = `${p.organisationName}   ${d.record.reference}   Made ${made}`;
  const path = (f: { parent_id: string | null; exhibit: string; filename: string }) => `${f.parent_id ? "working copies" : "originals"}/${safeName(`${f.exhibit.replace("/", "-")} ${f.filename}`)}`;
  const record = await textPdf(`${typeDef(d.record.type).label} ${d.record.reference}`, [{ lines: [d.record.title, `Written by ${d.record.author_name}. Happened ${whenText(d.record.occurred_at)}.${d.record.site_name ? ` Site: ${d.record.site_name}.` : ""}`, ...(d.record.data.details ? detailLines(d.record.data.details) : []), d.record.body || "No description."] }, ...d.versions.map((v) => ({ heading: `Version ${v.version}, ${whenText(v.created_at)}`, lines: [`${v.who ?? "Vardren"}: ${v.reason}`, v.title, ...(v.data?.details ? detailLines(v.data.details) : []), v.body || "No description."] }))], footer);
  const custody = await textPdf("Evidence and custody record", [{ lines: [`Record ${d.record.reference}. ${d.files.length} file${d.files.length === 1 ? "" : "s"}. Bundle made by ${p.name}, ${made}.`, "Each fingerprint (SHA-256) was taken on the device that sent the file, checked when it arrived, and checked again when this bundle was made. All matched."] },
    ...d.files.map((f) => ({ heading: `${f.exhibit}  ${f.filename}`, lines: [f.parent_id ? "Working copy made from an original listed here." : "Original, unchanged.", `Sent by ${f.who}, ${whenText(f.created_at)}. ${f.size_bytes} bytes. ${f.mime}.`, `SHA-256 ${f.sha256}`, ...d.custody.filter((c) => c.evidence_id === f.id).map((c) => `${whenText(c.created_at)}  ${c.who ?? "Vardren"}: ${c.action}${c.detail ? `. ${c.detail}` : ""}`)] }))], footer);
  const zip = new yazl.ZipFile(), list: string[] = [];
  const add = (name: string, bytes: Uint8Array) => { zip.addBuffer(Buffer.from(bytes), name); list.push(`${digest(bytes)}  ${name}`); };
  add("record.pdf", record); add("custody.pdf", custody);
  for (const f of d.files) { zip.addReadStreamLazy(path(f), { compress: false }, (done) => done(null, readFile("evidence", f.object_key))); list.push(`${f.sha256}  ${path(f)}`); }
  zip.addBuffer(Buffer.from(list.join("\n") + "\n"), "SHA256SUMS.txt");
  return zipResponse(zip, `${d.record.reference}-bundle.zip`);
}

/** Checks one stored file against its fingerprint and records the result. A failure alerts every administrator. */
export async function checkFile(org: string, actor: string | null, e: { id: string; object_key: string; sha256: string }): Promise<boolean> {
  const intact = await fingerprint("evidence", e.object_key).then((f) => f.sha256 === e.sha256, (error) => { if ([404, "ENOENT"].includes(error?.code)) return false; throw error; });
  await withTenant(org, async (db) => {
    await db.query("update evidence set last_verified_at = now() where id = $1", [e.id]);
    if (actor || !intact) await db.query("insert into custody_events (organisation_id, evidence_id, actor_id, action, detail) values ($1, $2, $3, $4, '')", [org, e.id, actor, intact ? "Integrity check passed" : "INTEGRITY CHECK FAILED"]);
    if (!intact) { await writeAudit(db, org, actor, "evidence.integrity_failed", { type: "evidence", id: e.id }); await notify(db, org, await peopleCovering(db, null, ["administrator"]), { title: "An evidence file failed its integrity check", href: `/office/evidence/${e.id}`, urgent: true }); }
  });
  return intact;
}
/** Nightly: the files that have waited longest, up to 100 files or 1 GB for each organisation, so everything is checked in turn. */
export async function sweepIntegrity(org: string): Promise<{ checked: number; damaged: number }> {
  const rows = await withTenant(org, async (db) => (await db.query("select id, object_key, sha256, size_bytes from evidence where status = 'verified' and (last_verified_at is null or last_verified_at < now() - interval '7 days') order by last_verified_at nulls first limit 100")).rows);
  let checked = 0, damaged = 0, size = 0;
  for (const e of rows) { if (checked && size + Number(e.size_bytes) > 1024 ** 3) break; size += Number(e.size_bytes); if (!(await checkFile(org, null, e))) damaged += 1; checked += 1; }
  return { checked, damaged };
}

/** What an approved-contractor assessor asks for, as spreadsheets. Statuses and dates only: no licence numbers, screening detail or medical data. */
export async function assessorPack(p: Principal, from: string, to: string): Promise<Response> {
  need(p, "admin.manage");
  const ready = await readiness(p), a = fromLondon(from, "00:00"), b = fromLondon(addDays(to, 1), "00:00"), zip = new yazl.ZipFile();
  const sheet = (name: string, heads: string[], rows: unknown[][]) => zip.addBuffer(Buffer.from(toCsv(heads, rows)), `${name}.csv`);
  sheet("working today", ["Person", "Site", "Shift", "SIA licence", "Right to work", "Screening", "Induction"], ready.map((r) => [r.name, r.site, r.status, r.licence ?? "missing", r.rightToWork ?? "missing", r.screening ?? "missing", r.induction]));
  await inTenant(p, async ({ db, audit }) => {
    const rows = async (db2: PoolClient, sql: string, params: unknown[] = []) => (await db2.query({ text: sql, values: params, rowMode: "array" })).rows as unknown[][];
    sheet("staff papers", ["Person", "Register", "Item", "Status", "Expires"], await rows(db, "select p.display_name, i.kind, i.title, i.status, to_char(i.expires_on, 'YYYY-MM-DD') from items i join people p on p.id = i.person_id where p.active and i.kind in ('licence', 'training', 'right-to-work', 'screening', 'induction') and i.status <> 'withdrawn' order by 1, 2"));
    sheet("site assurance", ["Site", "Item", "Status", "Review due"], await rows(db, "select coalesce(s.name, 'Every site'), i.title, i.status, to_char(i.expires_on, 'YYYY-MM-DD') from items i left join sites s on s.id = i.site_id where i.kind = 'site-assurance' order by 1, 2"));
    sheet("instructions signed", ["Document", "Version", "Person", "Signed at"], await rows(db, "select d.title, g.version, p.display_name, g.signed_at from document_signatures g join documents d on d.id = g.document_id join people p on p.id = g.person_id where g.signed_at >= $1 and g.signed_at < $2 order by g.signed_at", [a, b]));
    sheet("patrol visits", ["Site", "Checkpoint", "Visits", "Last visit"], await rows(db, "select s.name, i.title, count(c.id)::int, max(c.scanned_at) from items i join sites s on s.id = i.site_id left join patrol_scans c on c.checkpoint_id = i.id and c.scanned_at >= $1 and c.scanned_at < $2 where i.kind = 'checkpoint' and i.status = 'active' group by 1, 2 order by 1, 2", [a, b]));
    sheet("alerts and response", ["Reference", "Type", "Site", "Raised", "Answered", "Closed"], await rows(db, "select r.reference, r.type, s.name, r.created_at, r.acknowledged_at, r.resolved_at from records r left join sites s on s.id = r.site_id where r.type in ('assistance_request', 'lone_worker_check') and r.created_at >= $1 and r.created_at < $2 order by r.created_at", [a, b]));
    sheet("access changes", ["When", "By", "Change"], await rows(db, "select e.created_at, coalesce(p.display_name, 'Vardren'), e.action from audit_events e left join people p on p.id = e.actor_id where e.action ~ '^(person|clearance|support|share)\\.' and e.created_at >= $1 and e.created_at < $2 order by e.id", [a, b]));
    await audit("report.assessor_pack", undefined, { from, to });
  });
  return zipResponse(zip, `assessor-pack-${localParts(new Date()).date}.zip`);
}
