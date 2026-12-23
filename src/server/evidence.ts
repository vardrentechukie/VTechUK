import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import type { PoolClient } from "pg";
import { z } from "zod";
import { action, inTenant, limit, writeAudit } from "./action";
import { withTenant } from "./db";
import { HttpError, notFoundError, refuse } from "./errors";
import { notify, peopleCovering } from "./notify";
import { need, needRecentSignIn, type Principal } from "./principal";
import { loadRecord } from "./records";
import { siteReport, type SiteReport } from "./reports";
import { acceptUpload, acceptedTypes, documentTypes, fingerprint, maxBytes, readFile, uploadTarget } from "./storage";

const fileInput = { id: z.uuid(), filename: z.string().trim().min(1).max(200).transform((n) => n.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")), size: z.number().int().min(1).max(maxBytes, "Files can be up to 500 MB"), sha256: z.string().regex(/^[0-9a-f]{64}$/) };
const custody = (db: PoolClient, org: string, id: string, actor: string | null, what: string, detail = "") =>
  db.query("insert into custody_events (organisation_id, evidence_id, actor_id, action, detail) values ($1, $2, $3, $4, $5)", [org, id, actor, what, detail]);

/** Step one: the device says what it is about to send, including its SHA-256. */
const begin = action(z.object({ ...fileInput, recordId: z.uuid(), mime: z.enum(acceptedTypes, "That type of file is not accepted") }), async ({ p, db }, i) => {
  if (!p.has("evidence")) throw refuse();
  const record = await loadRecord(db, p, i.recordId);
  if (record.author_id !== p.id && !p.can("evidence.manage") && !p.can("live.manage")) throw refuse();
  const old = (await db.query("select uploaded_by, status, object_key, sha256 from evidence where id = $1", [i.id])).rows[0];
  if (old && (old.uploaded_by !== p.id || old.sha256 !== i.sha256)) throw new HttpError(409, "That already exists.");
  if (old?.status === "verified") return { done: true };
  const key = `${p.organisationId}/${i.recordId}/${i.id}`;
  if (!old) await db.query("insert into evidence (id, organisation_id, record_id, filename, mime, size_bytes, sha256, object_key, uploaded_by) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)", [i.id, p.organisationId, i.recordId, i.filename, i.mime, i.size, i.sha256, key, p.id]);
  return { upload: await uploadTarget(key, i.mime, i.size, `/api/files/local/${i.id}`) };
});

/** Step two, outside a transaction because it reads the whole file: check it, file it, start its custody history. */
export async function completeEvidence(p: Principal, id: string): Promise<void> {
  const e = await inTenant(p, async ({ db }) => (await db.query("select * from evidence where id = $1 and uploaded_by = $2", [id, p.id])).rows[0]);
  if (!e) throw notFoundError("That upload");
  if (e.status === "verified") return;
  const problem = await acceptUpload(e.object_key, "evidence", { sha256: e.sha256, size: Number(e.size_bytes), mime: e.mime });
  await inTenant(p, async ({ db, audit }) => {
    const changed = await db.query("update evidence set status = $2 where id = $1 and status = 'uploading'", [id, problem ? "failed" : "verified"]);
    if (!changed.rowCount) return;
    await custody(db, p.organisationId, id, p.id, problem ? "Refused" : "Received and verified", problem ?? `SHA-256 ${e.sha256}`);
    await audit(problem ? "evidence.refused" : "evidence.received", { type: "record", id: e.record_id }, { evidenceId: id, filename: e.filename, problem });
  });
  if (problem) throw new HttpError(409, `${problem}. Send it again.`);
}

export const evidenceDetail = (p: Principal, id: string) => inTenant(p, async ({ db }) => {
  const e = (await db.query("select e.*, u.display_name as who from evidence e join people u on u.id = e.uploaded_by where e.id = $1", [id])).rows[0];
  if (!e || !p.has("evidence")) throw notFoundError("That evidence");
  const record = await loadRecord(db, p, e.record_id);
  const history = (await db.query("select c.action, c.detail, c.created_at, u.display_name as who from custody_events c left join people u on u.id = c.actor_id where c.evidence_id = $1 order by c.id desc", [id])).rows as { action: string; detail: string; created_at: Date; who: string | null }[];
  return { evidence: e as { id: string; filename: string; mime: string; size_bytes: string; sha256: string; status: string; created_at: Date; who: string; object_key: string }, record, history };
});
export const listEvidence = (p: Principal) => inTenant(p, async ({ db }) => {
  need(p, "evidence.manage", "evidence");
  return (await db.query(`select e.id, e.filename, e.size_bytes, e.status, e.created_at, u.display_name as who, r.reference, r.id as record_id from evidence e join people u on u.id = e.uploaded_by join records r on r.id = e.record_id
    where e.status <> 'uploading' and (r.sensitivity = 'standard' or (r.sensitivity = 'medical' and $1) or (r.sensitivity = 'intelligence' and $2)) and ($3 or r.site_id is null or r.site_id = any($4::uuid[])) order by e.created_at desc limit 300`,
    [p.can("medical.read"), p.can("intel.use"), p.role === "administrator", p.siteIds])).rows as { id: string; filename: string; size_bytes: string; status: string; created_at: Date; who: string; reference: string; record_id: string }[];
});
export async function openEvidence(p: Principal, id: string) {
  const { evidence: e } = await evidenceDetail(p, id);
  if (e.status !== "verified") throw new HttpError(409, "That file did not pass its checks");
  await inTenant(p, ({ db }) => custody(db, p.organisationId, id, p.id, "Opened"));
  return fileResponse("evidence", e.object_key, e.filename, e.mime);
}
/** Reads the stored file again and compares it with the fingerprint taken on the officer's device. */
export async function verifyEvidence(p: Principal, id: string): Promise<{ intact: boolean }> {
  const { evidence: e } = await evidenceDetail(p, id);
  need(p, "evidence.manage");
  const intact = await fingerprint("evidence", e.object_key).then((f) => f.sha256 === e.sha256, () => false);
  await inTenant(p, async ({ db, audit }) => {
    await custody(db, p.organisationId, id, p.id, intact ? "Integrity check passed" : "INTEGRITY CHECK FAILED");
    if (!intact) { await audit("evidence.integrity_failed", { type: "evidence", id }); await notify(db, p.organisationId, await peopleCovering(db, null, ["administrator"]), { title: "An evidence file failed its integrity check", href: `/office/evidence/${id}`, urgent: true }); }
  });
  return { intact };
}
/** Files are only ever offered as downloads (or shown, for images, inside a sandbox), so an uploaded file can never run in our pages. */
export function fileResponse(bucket: "evidence" | "documents", key: string, filename: string, mime: string): Response {
  return new Response(Readable.toWeb(readFile(bucket, key)) as ReadableStream, { headers: {
    "content-type": mime, "content-disposition": `${mime.startsWith("image/") ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(filename)}`,
    "cache-control": "private, no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" } });
}

// ---------------------------------------------------------------- Documents
export type DocumentRow = { id: string; title: string; category: string; status: "draft" | "pending" | "published" | "retired"; needs_signature: boolean; review_on: string | null; current_version: number; before_booking: boolean; site_name: string | null; updated_at: Date; submitted_by: string | null; created_by: string; signed: boolean };
const docSelect = `select d.id, d.title, d.category, d.status, d.needs_signature, to_char(d.review_on, 'YYYY-MM-DD') as review_on, d.current_version, d.before_booking, (select name from sites where id = d.site_id) as site_name, d.updated_at, d.submitted_by, d.created_by,
  exists (select 1 from document_signatures g where g.document_id = d.id and g.version = d.current_version and g.person_id = $1) as signed from documents d`;
export const listDocuments = (p: Principal) => inTenant(p, async ({ db }) => (p.has("documents") ? (await db.query<DocumentRow>(`${docSelect} where d.status = 'published' or $2 order by d.updated_at desc limit 500`, [p.id, p.can("documents.manage")])).rows : []));
async function loadDocument(db: PoolClient, p: Principal, id: string): Promise<DocumentRow> {
  const d = p.has("documents") && (await db.query<DocumentRow>(`${docSelect} where d.id = $3 and (d.status = 'published' or $2)`, [p.id, p.can("documents.manage"), id])).rows[0];
  if (!d) throw notFoundError("That document");
  return d;
}
export const documentDetail = (p: Principal, id: string) => inTenant(p, async ({ db }) => {
  const document = await loadDocument(db, p, id);
  const manage = p.can("documents.manage");
  const versions = (await db.query("select v.version, v.filename, v.size_bytes, v.sha256, v.status, v.created_at, u.display_name as who from document_versions v join people u on u.id = v.uploaded_by where v.document_id = $1 and v.status <> 'uploading' and ($2 or v.version = $3) order by v.version desc", [id, manage, document.current_version])).rows as { version: number; filename: string; size_bytes: string; sha256: string; status: string; created_at: Date; who: string }[];
  const signatures = manage ? (await db.query("select g.version, g.typed_name, g.signed_at, u.display_name as who from document_signatures g join people u on u.id = g.person_id where g.document_id = $1 order by g.signed_at desc", [id])).rows as { version: number; typed_name: string; signed_at: Date; who: string }[] : [];
  const outstanding = manage && document.needs_signature && document.status === "published" ? (await db.query("select display_name from people where active and ($3::uuid is null or $3 = any(site_ids)) and id not in (select person_id from document_signatures where document_id = $1 and version = $2) order by display_name", [id, document.current_version, (await db.query("select site_id from documents where id = $1", [id])).rows[0].site_id])).rows.map((r) => r.display_name as string) : [];
  return { document, versions, signatures, outstanding, manage };
});
const documentCreate = action(z.object({ title: z.string().trim().min(3).max(160), category: z.enum(["Policy", "Assignment instructions", "Risk assessment", "Form", "Contract", "Other"]), needsSignature: z.coerce.boolean().default(false), beforeBooking: z.coerce.boolean().default(false), siteId: z.uuid().nullish().or(z.literal("").transform(() => null)), reviewOn: z.iso.date().nullish().or(z.literal("").transform(() => null)) }), async ({ p, db, audit }, i) => {
  need(p, "documents.manage", "documents");
  const { rows } = await db.query("insert into documents (organisation_id, title, category, needs_signature, review_on, created_by, before_booking, site_id) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id", [p.organisationId, i.title, i.category, i.needsSignature || i.beforeBooking, i.reviewOn ?? null, p.id, i.beforeBooking, i.siteId ?? null]);
  await audit("document.created", { type: "document", id: rows[0].id }, { title: i.title });
  return { id: rows[0].id };
});
const documentBegin = action(z.object({ ...fileInput, documentId: z.uuid(), mime: z.enum(documentTypes, "Use a PDF, plain text, PNG or JPEG file") }), async ({ p, db }, i) => {
  need(p, "documents.manage", "documents");
  await db.query("select 1 from documents where id = $1 for update", [i.documentId]);
  const d = await loadDocument(db, p, i.documentId);
  if (d.status === "retired") throw new HttpError(409, "That document has been retired");
  const key = `${p.organisationId}/${i.documentId}/${i.id}`;
  await db.query("insert into document_versions (id, organisation_id, document_id, version, filename, mime, size_bytes, sha256, object_key, uploaded_by) select $1, $2, $3, coalesce(max(version), 0) + 1, $4, $5, $6, $7, $8, $9 from document_versions where document_id = $3", [i.id, p.organisationId, i.documentId, i.filename, i.mime, i.size, i.sha256, key, p.id]);
  return { upload: await uploadTarget(key, i.mime, i.size, `/api/files/local/${i.id}`) };
});
export async function completeDocument(p: Principal, id: string): Promise<void> {
  const v = await inTenant(p, async ({ db }) => (await db.query("select * from document_versions where id = $1 and uploaded_by = $2", [id, p.id])).rows[0]);
  if (!v) throw notFoundError("That upload");
  if (v.status !== "uploading") return;
  const problem = await acceptUpload(v.object_key, "documents", { sha256: v.sha256, size: Number(v.size_bytes), mime: v.mime });
  await inTenant(p, async ({ db, audit }) => {
    await db.query("update document_versions set status = $2 where id = $1", [id, problem ? "failed" : "verified"]);
    // A new version needs approving again before staff see it.
    if (!problem) await db.query("update documents set current_version = $2, status = 'draft', updated_at = now() where id = $1", [v.document_id, v.version]);
    await audit(problem ? "document.refused" : "document.version_added", { type: "document", id: v.document_id }, { version: v.version, sha256: v.sha256 });
  });
  if (problem) throw new HttpError(409, `${problem}. Send it again.`);
}
const documentMove = action(z.object({ id: z.uuid(), to: z.enum(["pending", "published", "draft", "retired"]) }), async ({ p, db, audit }, { id, to }) => {
  need(p, "documents.manage", "documents");
  await db.query("select 1 from documents where id = $1 for update", [id]);
  const d = await loadDocument(db, p, id);
  const allowed = { draft: ["pending", "retired"], pending: ["published", "draft"], published: ["retired"], retired: [] as string[] }[d.status];
  if (!allowed.includes(to)) throw new HttpError(409, "That document cannot move to that state from here");
  if (to === "pending" && !d.current_version) throw new HttpError(409, "Add the file first");
  if (to === "published" && d.submitted_by === p.id) throw refuse("Someone else has to approve a document you submitted");
  await db.query("update documents set status = $2, submitted_by = case when $2 = 'pending' then $3::uuid else submitted_by end, updated_at = now() where id = $1", [id, to, p.id]);
  await audit("document.moved", { type: "document", id }, { from: d.status, to, version: d.current_version });
  if (to === "published" && d.needs_signature) await notify(db, p.organisationId, (await db.query("select id from people where active and ((select site_id from documents where id = $1) is null or (select site_id from documents where id = $1) = any(site_ids))", [id])).rows.map((r) => r.id), { title: "A document needs your signature", body: d.title, href: `/field/documents/${id}` });
});
const sign = action(z.object({ id: z.uuid(), typedName: z.string().trim().min(3, "Type your full name").max(120), agree: z.literal(true, "Tick the box to confirm you have read it") }), async ({ p, db, audit }, i) => {
  const d = await loadDocument(db, p, i.id);
  if (d.status !== "published" || !d.needs_signature) throw new HttpError(409, "That document is not waiting for signatures");
  if (d.signed) return;
  const v = (await db.query("select sha256 from document_versions where document_id = $1 and version = $2", [i.id, d.current_version])).rows[0];
  await db.query("insert into document_signatures (organisation_id, document_id, version, person_id, typed_name, sha256) values ($1, $2, $3, $4, $5, $6)", [p.organisationId, i.id, d.current_version, p.id, i.typedName, v.sha256]);
  await audit("document.signed", { type: "document", id: i.id }, { version: d.current_version, sha256: v.sha256 });
});
export const openDocument = (p: Principal, id: string, version?: number) => inTenant(p, async ({ db }) => {
  const d = await loadDocument(db, p, id);
  const want = version && p.can("documents.manage") ? version : d.current_version;
  const v = (await db.query("select * from document_versions where document_id = $1 and version = $2 and status = 'verified'", [id, want])).rows[0];
  if (!v) throw notFoundError("That version");
  return fileResponse("documents", v.object_key, v.filename, v.mime);
});

// ---------------------------------------------------------------- Sharing outside the organisation
const hashToken = (secret: string) => createHash("sha256").update(secret).digest("hex");
export type ShareRow = { id: string; kind: string; label: string; recipient: string; reason: string; days: number; status: string; expires_at: Date | null; opened_count: number; requested_by: string; requester: string; decider: string | null; created_at: Date };
export const listShares = (p: Principal) => inTenant(p, async ({ db }) => {
  if (!p.can("evidence.manage") && !p.can("documents.manage")) throw refuse();
  return (await db.query<ShareRow>("select s.*, a.display_name as requester, b.display_name as decider from shares s join people a on a.id = s.requested_by left join people b on b.id = s.decided_by where $1 or s.requested_by = $2 or s.kind <> 'evidence' order by s.created_at desc limit 200", [p.can("evidence.manage"), p.id])).rows;
});
const request = action(z.object({ kind: z.enum(["evidence", "document", "site_report"]), targetId: z.uuid(), recipient: z.string().trim().min(3, "Say who it is for").max(200), reason: z.string().trim().min(5, "Say why it is being shared").max(500), days: z.coerce.number().int().min(1).max(30), from: z.iso.date().optional(), to: z.iso.date().optional() }), async ({ p, db, audit }, i) => {
  let label: string, snapshot: SiteReport | null = null;
  if (i.kind === "evidence") {
    need(p, "evidence.manage", "evidence");
    const e = (await db.query("select filename, record_id, status from evidence where id = $1", [i.targetId])).rows[0];
    if (!e || e.status !== "verified") throw notFoundError("That evidence");
    label = `${e.filename} (${(await loadRecord(db, p, e.record_id)).reference})`;
  } else if (i.kind === "document") {
    need(p, "documents.manage", "documents");
    const d = await loadDocument(db, p, i.targetId);
    if (d.status !== "published") throw new HttpError(409, "Only a published document can be shared");
    label = d.title;
  } else {
    need(p, "reports.read");
    if (!i.from || !i.to || !p.siteIds.includes(i.targetId)) throw new HttpError(400, "Choose a site and dates");
    // The figures are frozen now, so what is approved is exactly what the client sees.
    snapshot = await siteReport(db, i.targetId, i.from, i.to);
    label = `${snapshot.site}: ${i.from} to ${i.to}`;
  }
  const { rows } = await db.query("insert into shares (organisation_id, kind, target_id, label, snapshot, recipient, reason, days, requested_by) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id", [p.organisationId, i.kind, i.targetId, label, snapshot && JSON.stringify(snapshot), i.recipient, i.reason, i.days, p.id]);
  await audit("share.requested", { type: "share", id: rows[0].id }, { kind: i.kind, label, recipient: i.recipient, reason: i.reason });
  await notify(db, p.organisationId, (await peopleCovering(db, null, ["administrator", "supervisor"])).filter((id) => id !== p.id), { title: "A request to share outside the organisation needs a decision", href: "/office/sharing" });
  return { id: rows[0].id };
});
const decide = action(z.object({ id: z.uuid(), to: z.enum(["approved", "refused", "revoked"]) }), async ({ p, db, audit }, { id, to }) => {
  const s = (await db.query("select * from shares where id = $1 for update", [id])).rows[0];
  if (!s) throw notFoundError("That request");
  need(p, s.kind === "evidence" ? "evidence.manage" : "documents.manage");
  if (s.kind === "evidence") await loadRecord(db, p, (await db.query("select record_id from evidence where id = $1", [s.target_id])).rows[0].record_id);
  if (to === "revoked") {
    if (s.status !== "approved") throw new HttpError(409, "That link is not active");
    await db.query("update shares set status = 'revoked', decided_by = $2 where id = $1", [id, p.id]);
    await audit("share.revoked", { type: "share", id });
    return {};
  }
  if (s.status !== "requested") throw new HttpError(409, "That request has already been decided");
  if (s.requested_by === p.id) throw refuse("Someone else has to approve your own request");
  if (to === "refused") {
    await db.query("update shares set status = 'refused', decided_by = $2 where id = $1", [id, p.id]);
    await audit("share.refused", { type: "share", id });
    return {};
  }
  needRecentSignIn(p);
  const secret = randomBytes(32).toString("base64url");
  await db.query("update shares set status = 'approved', decided_by = $2, token_hash = $3, expires_at = now() + make_interval(days => days) where id = $1", [id, p.id, hashToken(secret)]);
  await audit("share.approved", { type: "share", id }, { recipient: s.recipient, days: s.days });
  if (s.kind === "evidence") await custody(db, p.organisationId, s.target_id, p.id, "Shared outside the organisation", `To ${s.recipient}. ${s.reason}`);
  // Shown once. Only its hash is kept.
  return { link: `/share/${p.organisationId}.${secret}` };
});

/** What the holder of a link sees. Every wrong, expired or revoked link gets the same answer. */
export async function openShare(token: string, ip: string, download: boolean) {
  await limit(`share:${ip}`, 60, 300);
  const [org, secret] = token.split(".");
  if (!z.uuid().safeParse(org).success || !secret) return null;
  return withTenant(org, async (db) => {
    const s = (await db.query("select s.*, o.legal_name from shares s join organisations o on o.id = s.organisation_id where s.token_hash = $1 and s.status = 'approved' and s.expires_at > now() and o.status = 'active'", [hashToken(secret)])).rows[0];
    if (!s) return null;
    await db.query("update shares set opened_count = opened_count + 1 where id = $1", [s.id]);
    await writeAudit(db, org, null, download ? "share.downloaded" : "share.opened", { type: "share", id: s.id });
    const base = { label: s.label as string, kind: s.kind as string, organisation: s.legal_name as string, expires: s.expires_at as Date, report: s.snapshot as SiteReport | null };
    if (s.kind === "site_report" || !download) return { ...base, file: null };
    if (s.kind === "evidence") {
      const e = (await db.query("select * from evidence where id = $1", [s.target_id])).rows[0];
      await custody(db, org, e.id, null, "Downloaded through a shared link", `By ${s.recipient}`);
      return { ...base, file: fileResponse("evidence", e.object_key, e.filename, e.mime) };
    }
    const v = (await db.query("select v.* from document_versions v join documents d on d.id = v.document_id and d.current_version = v.version where d.id = $1 and d.status = 'published'", [s.target_id])).rows[0];
    return v ? { ...base, file: fileResponse("documents", v.object_key, v.filename, v.mime) } : null;
  });
}
export const evidenceActions = { "evidence.begin": begin, "document.create": documentCreate, "document.begin": documentBegin, "document.move": documentMove, "document.sign": sign, "share.request": request, "share.decide": decide };
