import "server-only";
import { logError } from "./log";
import type { Letter } from "@/domain/letter";
import { createHash, randomBytes, randomInt } from "node:crypto";
import { Readable } from "node:stream";
import type { PoolClient } from "pg";
import { z } from "zod";
import { action, inTenant, limit, writeAudit } from "./action";
import { withTenant } from "./db";
import { HttpError, notFoundError, refuse } from "./errors";
import { notify, peopleCovering } from "./notify";
import { whenText } from "@/domain/time";
import { need, needRecentSignIn, type Principal } from "./principal";
import { loadRecord } from "./records";
import { siteReport, type SiteReport } from "./reports";
import { checkFile } from "./packs";
import { canWatermark, watermark } from "./pdf";
import { sendOutbox } from "./outbox";
import { acceptUpload, acceptedTypes, documentTypes, maxBytes, readFile, uploadTarget } from "./storage";

const fileInput = { id: z.uuid(), filename: z.string().trim().min(1).max(200).transform((n) => n.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")), size: z.number().int().min(1).max(maxBytes, "Files can be up to 500 MB"), sha256: z.string().regex(/^[0-9a-f]{64}$/) };
const custody = (db: PoolClient, org: string, id: string, actor: string | null, what: string, detail = "") =>
  db.query("insert into custody_events (organisation_id, evidence_id, actor_id, action, detail) values ($1, $2, $3, $4, $5)", [org, id, actor, what, detail]);

/** Step one: the device says what it is about to send, including its SHA-256. */
const begin = action(z.object({ ...fileInput, recordId: z.uuid(), /** Set for a working copy, such as a picture with a face covered. The original is never touched. */ parentId: z.uuid().nullish(), mime: z.enum(acceptedTypes, "That type of file is not accepted") }), async ({ p, db }, i) => {
  if (!p.has("evidence")) throw refuse();
  const record = await loadRecord(db, p, i.recordId);
  if (record.author_id !== p.id && !p.can("evidence.manage") && !p.can("live.manage")) throw refuse();
  const old = (await db.query("select uploaded_by, status, object_key, sha256 from evidence where id = $1", [i.id])).rows[0];
  if (old && (old.uploaded_by !== p.id || old.sha256 !== i.sha256)) throw new HttpError(409, "That already exists.");
  if (old?.status === "verified") return { done: true };
  const key = `${p.organisationId}/${i.recordId}/${i.id}`;
  if (!old) {
    let exhibit: string;
    if (i.parentId) {
      need(p, "evidence.manage");
      const parent = (await db.query("select exhibit, parent_id from evidence where id = $1 and record_id = $2 and status = 'verified'", [i.parentId, i.recordId])).rows[0];
      if (!parent || parent.parent_id) throw new HttpError(409, "Make working copies from the original");
      exhibit = `${parent.exhibit} copy ${(await db.query("select count(*)::int + 1 as n from evidence where parent_id = $1", [i.parentId])).rows[0].n}`;
    } else {
      // The usual form: the initials of the person producing it, then a number that is theirs alone.
      await db.query("select pg_advisory_xact_lock(hashtext($1))", [`exhibit${p.id}`]);
      const letters = p.name.split(/\s+/).map((w) => w[0]).join("").toUpperCase().slice(0, 3);
      let n = (await db.query("select count(*)::int + 1 as n from evidence where uploaded_by = $1 and parent_id is null", [p.id])).rows[0].n;
      while ((await db.query("select 1 from evidence where exhibit = $1", [`${letters}/${n}`])).rowCount) n += 1;
      exhibit = `${letters}/${n}`;
    }
    await db.query("insert into evidence (id, organisation_id, record_id, filename, mime, size_bytes, sha256, object_key, uploaded_by, exhibit, parent_id) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)", [i.id, p.organisationId, i.recordId, i.filename, i.mime, i.size, i.sha256, key, p.id, exhibit, i.parentId ?? null]);
  }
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
    if (!problem && e.parent_id) await custody(db, p.organisationId, e.parent_id, p.id, "Working copy made", e.exhibit);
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
  const copies = (await db.query("select id, exhibit, filename from evidence where parent_id = $1 and status = 'verified' order by created_at", [id])).rows as { id: string; exhibit: string; filename: string }[];
  return { copies, evidence: e as { id: string; exhibit: string; parent_id: string | null; last_verified_at: Date | null; filename: string; mime: string; size_bytes: string; sha256: string; status: string; created_at: Date; who: string; object_key: string }, record, history };
});
export const listEvidence = (p: Principal) => inTenant(p, async ({ db }) => {
  need(p, "evidence.manage", "evidence");
  return (await db.query(`select e.id, e.exhibit, e.filename, e.size_bytes, e.status, e.created_at, u.display_name as who, r.reference, r.id as record_id from evidence e join people u on u.id = e.uploaded_by join records r on r.id = e.record_id
    where e.status <> 'uploading' and (r.sensitivity = 'standard' or (r.sensitivity = 'medical' and $1) or (r.sensitivity = 'intelligence' and $2)) and ($3 or r.site_id is null or r.site_id = any($4::uuid[])) order by e.created_at desc limit 300`,
    [p.can("medical.read"), p.intelOpen, p.role === "administrator", p.siteIds])).rows as { id: string; exhibit: string; filename: string; size_bytes: string; status: string; created_at: Date; who: string; reference: string; record_id: string }[];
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
  const intact = await checkFile(p.organisationId, p.id, e);
  return { intact };
}
/** Files are only ever offered as downloads (or shown, for images, inside a sandbox), so an uploaded file can never run in our pages. */
export function fileResponse(bucket: "evidence" | "documents", key: string, filename: string, mime: string): Response {
  return new Response(Readable.toWeb(readFile(bucket, key)) as ReadableStream, { headers: {
    "content-type": mime, "content-disposition": `${mime.startsWith("image/") ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(filename)}`,
    "cache-control": "private, no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" } });
}

// ---------------------------------------------------------------- Documents
export type DocumentRow = { id: string; title: string; category: string; status: "draft" | "pending" | "published" | "retired"; needs_signature: boolean; review_on: string | null; current_version: number; before_booking: boolean; site_id: string | null; site_name: string | null; updated_at: Date; submitted_by: string | null; created_by: string; signed: boolean };
const docSelect = `select d.id, d.title, d.category, d.status, d.needs_signature, to_char(d.review_on, 'YYYY-MM-DD') as review_on, d.current_version, d.before_booking, d.site_id, (select name from sites where id = d.site_id) as site_name, d.updated_at, d.submitted_by, d.created_by,
  exists (select 1 from document_signatures g where g.document_id = d.id and g.version = d.current_version and g.person_id = $1) as signed from documents d`;
/** A document for one site is only for the people who cover it. Administrators cover every site, including closed ones. */
const atMySites = (n: number) => `(d.site_id is null or $${n} or d.site_id = any($${n + 1}::uuid[]))`;
export const listDocuments = (p: Principal) => inTenant(p, async ({ db }) => (p.has("documents") ? (await db.query<DocumentRow>(`${docSelect} where (d.status = 'published' or $2) and ${atMySites(3)} order by d.updated_at desc limit 500`, [p.id, p.can("documents.manage"), p.role === "administrator", p.siteIds])).rows : []));
async function loadDocument(db: PoolClient, p: Principal, id: string): Promise<DocumentRow> {
  const d = p.has("documents") && (await db.query<DocumentRow>(`${docSelect} where d.id = $3 and (d.status = 'published' or $2) and ${atMySites(4)}`, [p.id, p.can("documents.manage"), id, p.role === "administrator", p.siteIds])).rows[0];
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
export type ShareRow = { id: string; kind: string; target_id: string; snapshot: SiteReport | null; label: string; recipient: string; recipient_email: string; watermark: boolean; reason: string; days: number; status: string; expires_at: Date | null; opened_count: number; requested_by: string; requester: string; decider: string | null; created_at: Date };
export const listShares = (p: Principal) => inTenant(p, async ({ db }) => {
  if (!p.can("evidence.manage") && !p.can("documents.manage")) throw refuse();
  return (await db.query<ShareRow>("select s.*, a.display_name as requester, b.display_name as decider from shares s join people a on a.id = s.requested_by left join people b on b.id = s.decided_by where $1 or s.requested_by = $2 or s.kind <> 'evidence' order by s.created_at desc limit 200", [p.can("evidence.manage"), p.id])).rows;
});
const request = action(z.object({ kind: z.enum(["evidence", "document", "site_report"]), targetId: z.uuid(), recipient: z.string().trim().min(3, "Say who it is for").max(200), recipientEmail: z.email("Enter their email address").transform((e) => e.toLowerCase()), watermark: z.coerce.boolean().default(false), reason: z.string().trim().min(5, "Say why it is being shared").max(500), days: z.coerce.number().int().min(1).max(30), from: z.iso.date().optional(), to: z.iso.date().optional() }), async ({ p, db, audit }, i) => {
  let label: string, snapshot: SiteReport | null = null;
  if (i.kind === "evidence") {
    need(p, "evidence.manage", "evidence");
    const e = (await db.query("select filename, exhibit, mime, size_bytes, record_id, status from evidence where id = $1", [i.targetId])).rows[0];
    if (!e || e.status !== "verified") throw notFoundError("That evidence");
    if (i.watermark && !canWatermark(e.mime, Number(e.size_bytes))) throw new HttpError(400, "Only PDF, PNG and JPEG files up to 40 MB can carry a watermark");
    label = `${e.exhibit} ${e.filename} (${(await loadRecord(db, p, e.record_id)).reference})`;
  } else if (i.kind === "document") {
    need(p, "documents.manage", "documents");
    const d = await loadDocument(db, p, i.targetId);
    if (d.status !== "published") throw new HttpError(409, "Only a published document can be shared");
    const v = (await db.query("select mime, size_bytes from document_versions where document_id = $1 and version = $2", [i.targetId, d.current_version])).rows[0];
    if (i.watermark && !canWatermark(v.mime, Number(v.size_bytes))) throw new HttpError(400, "Only PDF, PNG and JPEG files up to 40 MB can carry a watermark");
    label = d.title;
  } else {
    need(p, "reports.read");
    if (!i.from || !i.to || !p.siteIds.includes(i.targetId)) throw new HttpError(400, "Choose a site and dates");
    // The figures are frozen now, so what is approved is exactly what the client sees.
    snapshot = await siteReport(db, i.targetId, i.from, i.to);
    label = `${snapshot.site}: ${i.from} to ${i.to}`;
  }
  const { rows } = await db.query("insert into shares (organisation_id, kind, target_id, label, snapshot, recipient, reason, days, requested_by, recipient_email, watermark) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning id", [p.organisationId, i.kind, i.targetId, label, snapshot && JSON.stringify(snapshot), i.recipient, i.reason, i.days, p.id, i.recipientEmail, i.watermark]);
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
  const link = `/share/${p.organisationId}.${secret}`;
  await db.query("insert into outbox (organisation_id, channel, payload) values ($1, 'email', $2)", [p.organisationId, JSON.stringify({ to: s.recipient_email, subject: `${p.organisationName} has shared something with you`, kind: "Secure sharing", guest: true, heading: "Something has been shared with you", text: `${p.organisationName} has shared something with you securely through Vardren.\n\nWhen you open it, we will email you a code to confirm it is you.`, facts: [["Shared by", p.organisationName], ["Shared with", s.recipient], ["Available for", `${s.days} day${s.days === 1 ? "" : "s"}`]], action: "Open it securely", link: `${process.env.PUBLIC_URL ?? ""}${link}`, warning: "This is meant for you alone. Please do not forward it. If you were not expecting it, check with the sender before you open it." } satisfies Letter & { to: string })]);
  // Shown once. Only its hash is kept.
  return { link };
});

type OpenShare = { id: string; kind: string; target_id: string; label: string; snapshot: SiteReport | null; recipient: string; recipient_email: string; watermark: boolean; expires_at: Date; legal_name: string };
/** The share behind a link, if the link still works. */
async function shareFor<T>(token: string, ip: string, work: (db: PoolClient, s: OpenShare, org: string) => Promise<T>): Promise<T | null> {
  await limit(`share:${ip}`, 60, 300);
  const [org, secret] = token.split(".");
  if (!z.uuid().safeParse(org).success || !secret) return null;
  return withTenant(org, async (db) => {
    const s = (await db.query("select s.*, o.legal_name from shares s join organisations o on o.id = s.organisation_id where s.token_hash = $1 and s.status = 'approved' and s.expires_at > now() and o.status = 'active'", [hashToken(secret)])).rows[0];
    return s ? work(db, s, org) : null;
  });
}
const maskEmail = (e: string) => e.replace(/^(.).*(@.*)$/, "$1\u2026$2");
export const shareCookie = process.env.NODE_ENV === "production" ? "__Host-vardren_share" : "vardren_share";
/** Emails an eight-digit code to the person it was meant for. A forwarded link is no use without their mailbox. */
export async function sendShareCode(token: string, ip: string): Promise<{ sent: boolean }> {
  const org = await shareFor(token, ip, async (db, s, org) => {
    const recent = (await db.query("select count(*)::int as n from share_codes where share_id = $1 and created_at > now() - interval '15 minutes'", [s.id])).rows[0].n;
    if (recent >= 3) throw new HttpError(429, "Too many codes have been sent. Wait 15 minutes and try again.");
    if ((await db.query("select count(*)::int as n from share_codes where share_id = $1 and created_at > now() - interval '1 day'", [s.id])).rows[0].n >= 20) throw new HttpError(429, "Too many codes have been sent today. Try again tomorrow, or ask the sender for a new link.");
    const code = String(randomInt(100_000_000)).padStart(8, "0");
    await db.query("insert into share_codes (organisation_id, share_id, code_hash, expires_at) values ($1, $2, $3, now() + interval '10 minutes')", [org, s.id, hashToken(s.id + code)]);
    await db.query("insert into outbox (organisation_id, channel, payload) values ($1, 'email', $2)", [org, JSON.stringify({ to: s.recipient_email, subject: `Your code is ${code}`, kind: "Secure sharing", guest: true, heading: "Your code", text: `Enter this code to open what ${s.legal_name} has shared with you. It works for 10 minutes.`, code, link: "", warning: "Do not share this code with anyone. If you did not ask for it, ignore this email.", once: true } satisfies Letter & { to: string; once: true })]);
    return org;
  });
  if (org) await sendOutbox(org).catch((error) => logError("share code will be sent by the next job", error));
  return { sent: true };
}
export async function enterShareCode(token: string, ip: string, code: string): Promise<string> {
  const wrong = new HttpError(403, "That code is not right, or has run out. Ask for a new one.");
  // The attempt is counted in its own step, so a wrong code is never undone along with the refusal.
  const good = await shareFor(token, ip, async (db, s, org) => {
    const c = (await db.query("update share_codes set attempts = attempts + 1 where id = (select id from share_codes where share_id = $1 and used_at is null order by id desc limit 1) and expires_at > now() returning id, code_hash, attempts", [s.id])).rows[0];
    if (!c || c.attempts > 5 || c.code_hash !== hashToken(s.id + code)) return null;
    await db.query("update share_codes set used_at = now() where id = $1", [c.id]);
    const session = randomBytes(32).toString("base64url");
    await db.query("insert into share_sessions (token_hash, organisation_id, share_id, expires_at) values ($1, $2, $3, now() + interval '2 hours')", [hashToken(session), org, s.id]);
    await writeAudit(db, org, null, "share.confirmed", { type: "share", id: s.id }, { recipient: s.recipient_email });
    return session;
  });
  if (!good) throw wrong;
  return good;
}
/** What the confirmed recipient sees. Every wrong, expired or stopped link gets the same answer. */
export async function openShare(token: string, ip: string, session: string | undefined, download: boolean) {
  const found = await shareFor(token, ip, async (db, s, org) => {
    const base = { label: s.label, kind: s.kind, organisation: s.legal_name, expires: s.expires_at, watermark: s.watermark, email: maskEmail(s.recipient_email) };
    const ok = session && (await db.query("select 1 from share_sessions where token_hash = $1 and share_id = $2 and expires_at > now()", [hashToken(session), s.id])).rowCount;
    if (!ok) return { ...base, label: "", confirmed: false as const, report: null, file: null, mark: "" };
    await db.query("update shares set opened_count = opened_count + 1 where id = $1", [s.id]);
    await writeAudit(db, org, null, download ? "share.downloaded" : "share.opened", { type: "share", id: s.id });
    const out = { ...base, confirmed: true as const, report: s.snapshot, file: null as null | { bucket: "evidence" | "documents"; key: string; name: string; mime: string }, mark: `${s.recipient_email}  ${whenText(new Date())}` };
    if (s.kind === "site_report" || !download) return out;
    if (s.kind === "evidence") {
      const e = (await db.query("select * from evidence where id = $1 and status = 'verified'", [s.target_id])).rows[0];
      if (!e) throw new HttpError(409, "This file cannot be opened at the moment. Ask whoever sent it to you.");
      await custody(db, org, e.id, null, "Downloaded through a shared link", `By ${s.recipient_email}${s.watermark ? ", marked copy" : ", original"}`);
      return { ...out, file: { bucket: "evidence" as const, key: e.object_key, name: e.filename, mime: e.mime } };
    }
    const v = (await db.query("select v.* from document_versions v join documents d on d.id = v.document_id and d.current_version = v.version where d.id = $1 and d.status = 'published'", [s.target_id])).rows[0];
    return v ? { ...out, file: { bucket: "documents" as const, key: v.object_key, name: v.filename, mime: v.mime } } : null;
  });
  if (!found) return null;
  const f = found.file;
  if (!f) return { ...found, response: null };
  if (!found.watermark) return { ...found, response: fileResponse(f.bucket, f.key, f.name, f.mime) };
  const chunks: Buffer[] = [];
  for await (const c of readFile(f.bucket, f.key)) chunks.push(c as Buffer);
  const marked = await watermark(Buffer.concat(chunks), f.mime, found.mark).catch(() => { throw new HttpError(409, "This file could not be marked. Ask the sender to share it another way."); });
  return { ...found, response: new Response(Buffer.from(marked), { headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(f.name.replace(/\.\w+$/, "") + ".pdf")}`, "cache-control": "private, no-store" } }) };
}
export const evidenceActions = { "evidence.begin": begin, "document.create": documentCreate, "document.begin": documentBegin, "document.move": documentMove, "document.sign": sign, "share.request": request, "share.decide": decide };
