import "server-only";
import { headers } from "next/headers";
import type { PoolClient } from "pg";
import { z } from "zod";
import { legal, unfilled } from "@/config/legal";
import { CURRENT_DPIA_VERSION, CURRENT_NOTICE_VERSION, baselineNotice, breachUrgency, dataCategories, dpAccess, needsAcknowledgement, requestDue, type Notice } from "@/domain/data-protection";
import { dpia } from "@/domain/dpia";
import { fixedKeeping, keepRules, keepText, readChoices } from "@/domain/retention";
import { action, inTenant, parse, writeAudit } from "./action";
import { withClient } from "./clients";
import { withPlatform } from "./db";
import { HttpError, notFoundError, refuse } from "./errors";
import { notify, peopleCovering } from "./notify";
import { need, needRecentSignIn, type PlatformAdmin, type Principal } from "./principal";
import { hashAddress } from "./secrets";
import { fromLondon } from "@/domain/time";

const company = () => legal ?? unfilled;

/** Markdown with "## " headings, as an administrator writes it, into the notice's sections. */
function sectionsOf(markdown: string): Notice["sections"] {
  const out: Notice["sections"] = [];
  for (const block of markdown.split(/^## /m).map((b) => b.trim()).filter(Boolean)) {
    const [h, ...rest] = block.split("\n");
    out.push({ h: h.trim(), p: rest.join("\n").split(/\n\s*\n|\n- /).map((x) => x.replace(/^- /, "").trim()).filter(Boolean) });
  }
  return out.length ? out : [{ h: "Notice", p: [markdown] }];
}
const markdownOf = (n: Notice) => n.sections.map((s) => `## ${s.h}\n\n${s.p.join("\n\n")}`).join("\n\n");

/** The notice in force: the company's latest published version that asks for acknowledgement, or the baseline. */
export async function currentNoticeFor(db: PoolClient, org: string): Promise<Notice> {
  const name = (await db.query("select legal_name from organisations where id = $1", [org])).rows[0]?.legal_name ?? "Your employer";
  const v = (await db.query("select version, title, summary, body_markdown, dpia_version, published_at from dp_notice_versions where organisation_id = $1 order by published_at desc limit 1", [org])).rows[0];
  if (!v) return baselineNotice(company(), name);
  return { version: v.version, dpiaVersion: v.dpia_version, title: v.title, summary: v.summary, sections: sectionsOf(v.body_markdown), custom: true, publishedAt: v.published_at.toISOString() };
}
/** The version people must have acknowledged: the latest one published with "ask again", or the baseline. */
async function versionInForce(db: PoolClient, org: string): Promise<string> {
  return (await db.query("select version from dp_notice_versions where organisation_id = $1 and requires_reack order by published_at desc limit 1", [org])).rows[0]?.version ?? CURRENT_NOTICE_VERSION;
}
export async function hasAcknowledgedNotice(db: PoolClient, org: string, subjectType: "person" | "client_user", subjectId: string, version: string): Promise<boolean> {
  return Boolean((await db.query("select 1 from dp_acknowledgements where organisation_id = $1 and subject_type = $2 and subject_id = $3 and notice_version = $4", [org, subjectType, subjectId, version])).rowCount);
}

/** For the layouts: the notice to show, or null when this person has already acknowledged the version in force. One indexed lookup. */
export const noticeGate = (p: Principal) => inTenant(p, async ({ db }) => {
  const needed = await versionInForce(db, p.organisationId), had = (await db.query("select notice_version from dp_acknowledgements where subject_type = 'person' and subject_id = $1 and notice_version = $2", [p.id, needed])).rows[0]?.notice_version;
  if (!needsAcknowledgement(needed, had)) return null;
  const n = await currentNoticeFor(db, p.organisationId);
  return { ...n, version: needed };
});
/** The latest review, if it approved the DPIA and its review date has not passed. */
async function approvalOf(db: PoolClient): Promise<{ on: string; by: string } | null> {
  const r = (await db.query("select r.status, r.approved_at, r.next_review_due >= current_date as current, coalesce(nullif(r.reviewer_role, ''), x.display_name) as by from dpia_reviews r left join people x on x.id = r.reviewed_by order by r.created_at desc limit 1")).rows[0];
  return r?.status === "approved" && r.current ? { on: r.approved_at.toISOString().slice(0, 10), by: r.by ?? "an administrator" } : null;
}
/** The notice this person acknowledged last, to read again at any time. */
export const myNotice = (p: Principal) => inTenant(p, async ({ db }) => {
  const last = (await db.query("select notice_version, acknowledged_at from dp_acknowledgements where subject_type = 'person' and subject_id = $1 order by acknowledged_at desc limit 1", [p.id])).rows[0];
  return { notice: await currentNoticeFor(db, p.organisationId), acknowledged: last ? { version: last.notice_version as string, at: last.acknowledged_at as Date } : null, approved: await approvalOf(db) };
});

async function caller() {
  const h = await headers(), list = (h.get("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const address = list.at(process.env.BEHIND_LOAD_BALANCER === "1" ? -2 : -1) ?? "";
  return { ua: (h.get("user-agent") ?? "").slice(0, 250), ip: address ? hashAddress(address) : "" };
}
const ackInput = z.object({ version: z.string().regex(/^\d{4}\.\d{1,3}$/), confirmed: z.literal(true, "Tick the box to say you have read it") });

/** Anyone signed in, officers included. Acknowledging the same version twice changes nothing. */
const acknowledge = action(ackInput, async ({ p, db, audit }, i) => {
  if (i.version !== (await versionInForce(db, p.organisationId))) throw new HttpError(409, "A newer notice has been published. Read it and acknowledge that one.");
  const c = await caller();
  const r = await db.query("insert into dp_acknowledgements (subject_type, subject_id, role, notice_version, dpia_version, user_agent, ip_hash) values ('person', $1, $2, $3, $4, $5, $6) on conflict do nothing", [p.id, p.role, i.version, CURRENT_DPIA_VERSION, c.ua, c.ip]);
  if (r.rowCount) await audit("dp.acknowledged", { type: "person", id: p.id }, { version: i.version });
});

/** A client user acknowledges in the portal. */
export const clientNoticeGate = () => withClient(async (db, c) => {
  const needed = await versionInForce(db, c.org);
  if (await hasAcknowledgedNotice(db, c.org, "client_user", c.userId, needed)) return null;
  return { ...(await currentNoticeFor(db, c.org)), version: needed };
});
export const clientAcknowledge = (input: unknown) => withClient(async (db, c) => {
  const i = parse(ackInput, input);
  if (i.version !== (await versionInForce(db, c.org))) throw new HttpError(409, "A newer notice has been published. Read it and acknowledge that one.");
  const x = await caller();
  const r = await db.query("insert into dp_acknowledgements (organisation_id, subject_type, subject_id, role, notice_version, dpia_version, user_agent, ip_hash) values ($1, 'client_user', $2, 'client', $3, $4, $5, $6) on conflict do nothing", [c.org, c.userId, i.version, CURRENT_DPIA_VERSION, x.ua, x.ip]);
  if (r.rowCount) await writeAudit(db, c.org, null, "dp.acknowledged", { type: "client_user", id: c.userId }, { version: i.version });
  return { ok: true };
});

/** Vardren's own administrators acknowledge Vardren's notice, as its staff. */
export const platformNoticeGate = (a: PlatformAdmin) => withPlatform(async (db) => (await db.query("select 1 from platform_dp_acknowledgements where admin_email = $1 and notice_version = $2", [a.email, CURRENT_NOTICE_VERSION])).rowCount ? null : baselineNotice(company(), company().name));
export const platformDpActions = {
  "platform.dp.acknowledge": { schema: ackInput, run: async (a: PlatformAdmin, i: z.output<typeof ackInput>) => withPlatform(async (db) => {
    if (i.version !== CURRENT_NOTICE_VERSION) throw new HttpError(409, "A newer notice has been published.");
    const r = await db.query("insert into platform_dp_acknowledgements (admin_email, notice_version, dpia_version) values ($1, $2, $3) on conflict do nothing", [a.email, i.version, CURRENT_DPIA_VERSION]);
    if (r.rowCount) await db.query("insert into platform_audit (actor, action, detail) values ($1, 'dp.acknowledged', $2)", [a.email, JSON.stringify({ version: i.version })]);
    return { ok: true };
  }) },
};

// ------------------------------------------------------------------------------------------------------------------- The settings page
const viewer = (p: Principal) => { const a = dpAccess((c) => p.can(c as never)); if (a === "none") throw refuse(); return a; };
export const dataProtectionSettingsView = (p: Principal) => inTenant(p, async ({ db }) => {
  const access = viewer(p), admin = access === "admin", registers = admin || access === "registers";
  const notice = await currentNoticeFor(db, p.organisationId), inForce = await versionInForce(db, p.organisationId);
  const versions = (await db.query("select v.version, v.title, v.published_at, v.requires_reack, x.display_name as by from dp_notice_versions v left join people x on x.id = v.published_by order by v.published_at desc")).rows;
  const reviews = (await db.query("select r.*, to_char(r.next_review_due, 'YYYY-MM-DD') as next_due, x.display_name as reviewer from dpia_reviews r left join people x on x.id = r.reviewed_by order by r.created_at desc limit 20")).rows;
  const byRole = (await db.query(`select p.role, count(*)::int as total, count(a.id)::int as done from people p left join dp_acknowledgements a on a.subject_type = 'person' and a.subject_id = p.id and a.notice_version = $1 where p.active group by p.role order by p.role`, [inForce])).rows as { role: string; total: number; done: number }[];
  const clients = (await db.query(`select count(*)::int as total, count(a.id)::int as done from client_users u left join dp_acknowledgements a on a.subject_type = 'client_user' and a.subject_id = u.id and a.notice_version = $1 where u.status = 'active'`, [inForce])).rows[0] as { total: number; done: number };
  const people = admin ? (await db.query(`select p.id, p.display_name as name, p.email, p.role, a.acknowledged_at from people p left join dp_acknowledgements a on a.subject_type = 'person' and a.subject_id = p.id and a.notice_version = $1 where p.active order by (a.id is null) desc, p.display_name`, [inForce])).rows : null;
  const requests = registers ? (await db.query("select r.*, o.display_name as owner from dp_requests r left join people o on o.id = r.owner_id order by (r.status in ('responded', 'closed')), r.due_at limit 200")).rows : null;
  const breaches = registers ? (await db.query("select b.*, o.display_name as owner from dp_breaches b left join people o on o.id = b.owner_id order by (b.status = 'closed'), b.discovered_at desc limit 200")).rows.map((b) => ({ ...b, urgency: breachUrgency(b.ico_deadline_at, new Date(), b.ico_notified_at) })) : null;
  const owners = registers ? (await db.query("select id, display_name as name from people where active and role in ('supervisor', 'administrator') order by display_name")).rows : [];
  const keep = readChoices((p.settings as { retention?: { choices?: unknown } }).retention?.choices);
  const env = (k: string) => process.env[k] === "1";
  const processors = [
    { name: "Google Cloud, europe-west2 (London)", on: true, note: "Hosting, database, files and secrets." },
    { name: "Theo on Google Vertex AI", on: env("THEO_ENABLED") && env("THEO_TERMS_CONFIRMED"), note: env("THEO_ENABLED") ? `Region ${process.env.THEO_LOCATION || "not set: set THEO_LOCATION to europe-west2"}${env("THEO_TERMS_CONFIRMED") ? "" : ". Off until THEO_TERMS_CONFIRMED is set."}` : "Switched off." },
    { name: "Resend", on: Boolean(process.env.RESEND_API_KEY), note: "Email. Needs a signed DPA and a UK transfer mechanism." },
    { name: "Web Push (Apple, Google, Mozilla)", on: Boolean(process.env.VAPID_PUBLIC_KEY), note: "Alerts carry a title and a link only." },
    { name: "Have I Been Pwned", on: env("LEAKED_PASSWORD_CHECK"), note: "Only 5 characters of a SHA-1 fingerprint are sent." },
    { name: "Virus scanner (ClamAV)", on: Boolean(process.env.SCAN_URL), note: process.env.SCAN_URL ? "Private service. Check its signatures update daily." : "SCAN_URL is not set: uploads are not being scanned." },
  ];
  const retention = [...keepRules.map((r) => ({ label: r.label, value: keepText(keep[r.id]), hint: r.hint })), ...fixedKeeping.map((k) => ({ label: k.label, value: keepText(k.months), hint: k.why }))];
  return { access, admin, registers, notice, inForce, versions, doc: dpia(company()), approved: await approvalOf(db), legalMissing: !legal, reviews, byRole, clients, people, requests, breaches, owners, processors, retention, categories: dataCategories };
});

/** The acknowledgement list as CSV, for administrators. */
export const acknowledgementsCsv = (p: Principal) => inTenant(p, async ({ db, audit }) => {
  need(p, "admin.manage");
  const rows = (await db.query(`select a.subject_type, coalesce(x.display_name, u.name) as name, coalesce(x.email, u.email) as email, a.role, a.notice_version, a.dpia_version, a.acknowledged_at from dp_acknowledgements a
    left join people x on a.subject_type = 'person' and x.id = a.subject_id left join client_users u on a.subject_type = 'client_user' and u.id = a.subject_id order by a.acknowledged_at desc`)).rows;
  await audit("dp.acks_exported", undefined, { rows: rows.length });
  const cell = (v: unknown) => { const s = v instanceof Date ? v.toISOString() : String(v ?? ""); return /^[=+\-@\t\r]/.test(s) ? `"'${s.replaceAll('"', '""')}"` : /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
  return ["Type,Name,Email,Role,Notice version,DPIA version,Acknowledged at", ...rows.map((r) => [r.subject_type === "person" ? "Staff" : "Client", r.name, r.email, r.role, r.notice_version, r.dpia_version, r.acknowledged_at].map(cell).join(","))].join("\n");
});

// ----------------------------------------------------------------------------------------------------------------------- Changes
const publish = action(z.object({ version: z.string().trim().regex(/^\d{4}\.\d{1,3}$/, "Use a version like 2027.2"), title: z.string().trim().min(3).max(160), summary: z.string().trim().min(3).max(1000), body: z.string().trim().max(40000).default(""), requiresReack: z.boolean().default(true) }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage"); needRecentSignIn(p);
  const base = await currentNoticeFor(db, p.organisationId), body = i.body.length >= 20 ? i.body : markdownOf(base);
  if ((await db.query("select 1 from dp_notice_versions where version = $1", [i.version])).rowCount || i.version === CURRENT_NOTICE_VERSION && !base.custom) throw new HttpError(409, "That version number has been used. Choose a new one.", { issues: [{ path: "version", message: "Choose a new version number" }] });
  const last = (await db.query("select version from dp_notice_versions order by published_at desc limit 1")).rows[0]?.version ?? CURRENT_NOTICE_VERSION;
  if (i.version.localeCompare(last, undefined, { numeric: true }) <= 0) throw new HttpError(400, `The new version must come after ${last}`, { issues: [{ path: "version", message: `After ${last}` }] });
  await db.query("insert into dp_notice_versions (version, title, summary, body_markdown, dpia_version, published_by, requires_reack) values ($1, $2, $3, $4, $5, $6, $7)", [i.version, i.title, i.summary, body, CURRENT_DPIA_VERSION, p.id, i.requiresReack]);
  await audit("dp.notice_published", undefined, { version: i.version, requiresReack: i.requiresReack });
});
const review = action(z.object({ status: z.enum(["draft", "under_review", "approved", "review_due"]), reviewerRole: z.string().trim().max(120).default(""), dpoName: z.string().trim().max(120).default(""), residualRiskNote: z.string().trim().max(4000).default(""), nextReviewDue: z.iso.date("Choose the next review date") }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage"); needRecentSignIn(p);
  const today = new Date().toISOString().slice(0, 10);
  if (i.nextReviewDue <= today) throw new HttpError(400, "The next review must be in the future", { issues: [{ path: "nextReviewDue", message: "Choose a future date" }] });
  if (i.status === "approved" && i.nextReviewDue > new Date(Date.now() + 400 * 86_400_000).toISOString().slice(0, 10)) throw new HttpError(400, "Review it at least once a year", { issues: [{ path: "nextReviewDue", message: "Within a year" }] });
  if (i.status === "approved" && (!i.reviewerRole || !i.residualRiskNote)) throw new HttpError(400, "An approval needs the reviewer's role and a note on the remaining risk");
  const id = (await db.query("insert into dpia_reviews (dpia_version, status, reviewed_by, reviewer_role, dpo_name, residual_risk_note, next_review_due, approved_at) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id", [CURRENT_DPIA_VERSION, i.status, p.id, i.reviewerRole, i.dpoName, i.residualRiskNote, i.nextReviewDue, i.status === "approved" ? new Date() : null])).rows[0].id;
  await audit("dp.dpia_reviewed", { type: "dpia_review", id }, { status: i.status, next: i.nextReviewDue });
});
const ref = async (db: PoolClient, table: "dp_requests" | "dp_breaches", prefix: string) => `${prefix}-${new Date().getUTCFullYear()}-${String(((await db.query(`select count(*)::int as n from ${table}`)).rows[0].n as number) + 1).padStart(4, "0")}`;
const opt = z.preprocess((v) => (v === "" ? null : v), z.uuid().nullish());
const day = z.preprocess((v) => (v === "" || v === undefined ? null : v), z.iso.date().nullable());
const clock = z.preprocess((v) => (v === "" || v === undefined ? null : v), z.string().regex(/^\d{2}:\d{2}$/).nullable());
/** A date and an optional time typed in the form, as a moment in London. */
const at = (d: string | null, t: string | null, fallback = "12:00") => (d ? fromLondon(d, t ?? fallback) : null);
const registersOnly = (p: Principal) => { if (!(p.can("admin.manage") || p.can("compliance.manage"))) throw refuse(); };

const requestSave = action(z.object({ id: z.uuid().optional(), kind: z.enum(["sar", "erasure", "rectification", "objection", "complaint"]), requesterName: z.string().trim().min(2, "Who is asking?").max(160), requesterEmail: z.email("Enter their email address"), subjectPersonId: opt, receivedOn: day.default(null), pausedDays: z.coerce.number().int().min(0).max(365).default(0), status: z.enum(["open", "verifying_id", "searching", "redacting", "responded", "closed"]).default("open"), searchStep: z.string().trim().max(500).default(""), redactionChecked: z.boolean().default(false), outcomeSummary: z.string().trim().max(4000).default(""), ownerId: opt }), async ({ p, db, audit }, i) => {
  registersOnly(p);
  if (["responded", "closed"].includes(i.status) && i.kind === "sar" && !i.redactionChecked) throw new HttpError(400, "Confirm other people's information was checked and redacted before answering", { issues: [{ path: "redactionChecked", message: "Confirm redaction" }] });
  if (["responded", "closed"].includes(i.status) && i.outcomeSummary.length < 5) throw new HttpError(400, "Say what the outcome was", { issues: [{ path: "outcomeSummary", message: "Say what the outcome was" }] });
  const step = i.searchStep ? [{ at: new Date().toISOString(), by: p.name, step: i.searchStep }] : [];
  if (i.id) {
    const x = (await db.query("select received_at from dp_requests where id = $1 for update", [i.id])).rows[0];
    if (!x) throw notFoundError("That request");
    const due = requestDue(x.received_at, i.pausedDays);
    await db.query(`update dp_requests set kind = $2, requester_name = $3, requester_email = $4, subject_person_id = $5, paused_days = $6, due_at = $7, status = $8, search_log = search_log || $9::jsonb, redaction_checked = $10, outcome_summary = $11, owner_id = $12,
      closed_at = case when $8 = 'closed' then coalesce(closed_at, now()) end where id = $1`, [i.id, i.kind, i.requesterName, i.requesterEmail, i.subjectPersonId ?? null, i.pausedDays, due, i.status, JSON.stringify(step), i.redactionChecked, i.outcomeSummary, i.ownerId ?? null]);
    await audit("dp.request_updated", { type: "dp_request", id: i.id }, { status: i.status });
    return { id: i.id };
  }
  const received = at(i.receivedOn, null) ?? new Date();
  if (+received > Date.now() + 60_000) throw new HttpError(400, "It cannot have arrived in the future");
  const id = (await db.query("insert into dp_requests (ref, kind, requester_name, requester_email, subject_person_id, received_at, due_at, paused_days, status, search_log, owner_id) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning id",
    [await ref(db, "dp_requests", i.kind === "complaint" ? "DPC" : "DSR"), i.kind, i.requesterName, i.requesterEmail, i.subjectPersonId ?? null, received, requestDue(received, i.pausedDays), i.pausedDays, i.status, JSON.stringify(step), i.ownerId ?? p.id])).rows[0].id;
  await audit("dp.request_logged", { type: "dp_request", id }, { kind: i.kind });
  return { id };
});

const breachSave = action(z.object({ id: z.uuid().optional(), discoveredOn: day.default(null), discoveredTime: clock.default(null), severity: z.enum(["low", "medium", "high", "critical"]), affectedCountEst: z.coerce.number().int().min(0).max(100_000_000).default(0), dataCategories: z.preprocess((v) => (typeof v === "string" ? [v] : v ?? []), z.array(z.enum(dataCategories))).default([]), summary: z.string().trim().min(5, "Say what happened").max(4000), containmentActions: z.string().trim().max(4000).default(""), reportableToIco: z.boolean().default(false), notReportedRationale: z.string().trim().max(4000).default(""), icoReference: z.string().trim().max(80).default(""), icoNotifiedOn: day.default(null), icoNotifiedTime: clock.default(null), subjectsNotifiedOn: day.default(null), ownerId: opt, status: z.enum(["investigating", "contained", "reported", "closed"]).default("investigating") }), async ({ p, db, audit }, i) => {
  registersOnly(p);
  const icoAt = at(i.icoNotifiedOn, i.icoNotifiedTime), subjectsAt = at(i.subjectsNotifiedOn, null);
  if (!i.reportableToIco && ["closed"].includes(i.status) && i.notReportedRationale.length < 10) throw new HttpError(400, "Record why this breach was not reported to the ICO", { issues: [{ path: "notReportedRationale", message: "Say why it was not reported" }] });
  if (i.status === "reported" && (!icoAt || !i.icoReference)) throw new HttpError(400, "Enter when the ICO was told and their reference", { issues: [{ path: "icoReference", message: "Enter the ICO reference" }] });
  if ((i.severity === "high" || i.severity === "critical") && !i.reportableToIco && i.notReportedRationale.length < 10) throw new HttpError(400, "A high-risk breach is normally reported. If not, record why.", { issues: [{ path: "notReportedRationale", message: "Say why it is not being reported" }] });
  const args = [i.severity, i.affectedCountEst, i.dataCategories, i.summary, i.containmentActions, i.reportableToIco, i.notReportedRationale, i.icoReference, icoAt, subjectsAt, i.ownerId ?? null, i.status];
  if (i.id) {
    const r = await db.query("update dp_breaches set severity = $2, affected_count_est = $3, data_categories = $4, summary = $5, containment_actions = $6, reportable_to_ico = $7, not_reported_rationale = $8, ico_reference = $9, ico_notified_at = $10, subjects_notified_at = $11, owner_id = $12, status = $13 where id = $1 returning id", [i.id, ...args]);
    if (!r.rowCount) throw notFoundError("That breach");
    await audit("dp.breach_updated", { type: "dp_breach", id: i.id }, { status: i.status, reportable: i.reportableToIco });
    return { id: i.id };
  }
  const found = at(i.discoveredOn, i.discoveredTime) ?? new Date();
  if (+found > Date.now() + 60_000) throw new HttpError(400, "It cannot have been found in the future");
  const id = (await db.query("insert into dp_breaches (ref, discovered_at, severity, affected_count_est, data_categories, summary, containment_actions, reportable_to_ico, not_reported_rationale, ico_reference, ico_notified_at, subjects_notified_at, owner_id, status, created_by) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) returning id",
    [await ref(db, "dp_breaches", "BRX"), found, ...args.slice(0, 10), i.ownerId ?? p.id, i.status, p.id])).rows[0].id;
  await notify(db, p.organisationId, (await peopleCovering(db, null, ["administrator"])).filter((x) => x !== p.id), { title: "A personal data breach has been logged", body: "The ICO must be told within 72 hours if it is reportable.", href: "/office/settings/data-protection?tab=breaches", urgent: i.severity === "high" || i.severity === "critical" });
  await audit("dp.breach_logged", { type: "dp_breach", id }, { severity: i.severity });
  return { id };
});

export const dataProtectionActions = { "dp.acknowledge": acknowledge, "dp.notice.publish": publish, "dp.dpia.review": review, "dp.request.save": requestSave, "dp.breach.save": breachSave };

// ------------------------------------------------------------------------------------------------------------------- Background sweeps
/** Hourly-safe (runs every minute, alerts once each): breaches at 48 and 72 hours. Daily: requests due within 5 days, DPIA reviews within 30. */
export async function sweepBreaches(db: PoolClient, org: string): Promise<number> {
  let n = 0;
  const admins = await peopleCovering(db, null, ["administrator"]);
  for (const [col, hours, title] of [["alerted_48_at", 24, "24 hours left to report a breach to the ICO"], ["alerted_72_at", 0, "The 72 hours to report a breach have passed"]] as const) {
    const due = (await db.query(`update dp_breaches set ${col} = now() where status in ('investigating', 'contained') and ico_notified_at is null and ${col} is null and now() >= ico_deadline_at - make_interval(hours => $1) returning id, owner_id, ref`, [hours])).rows;
    for (const b of due) { await notify(db, org, [...new Set([...(b.owner_id ? [b.owner_id] : []), ...admins])], { title, body: `${b.ref}. Report it, or record why it is not reportable.`, href: "/office/settings/data-protection?tab=breaches", urgent: true }); n += 1; }
  }
  return n;
}
export async function chaseDataProtection(db: PoolClient, org: string): Promise<Record<string, number>> {
  const today = new Date().toISOString().slice(0, 10);
  const due = (await db.query("update dp_requests set reminded_on = $1 where status not in ('responded', 'closed') and due_at <= now() + interval '5 days' and reminded_on is distinct from $1 returning ref, owner_id, due_at < now() as late", [today])).rows;
  for (const r of due) await notify(db, org, r.owner_id ? [r.owner_id] : await peopleCovering(db, null, ["administrator"]), { title: r.late ? "A data protection request is overdue" : "A data protection request is due within 5 days", body: r.ref, href: "/office/settings/data-protection?tab=requests" });
  const last = (await db.query("select next_review_due::text as due from dpia_reviews order by created_at desc limit 1")).rows[0];
  const reviewSoon = last && last.due <= new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10) && new Date().getUTCDate() === 1 ? 1 : 0;
  if (reviewSoon) await notify(db, org, await peopleCovering(db, null, ["administrator"]), { title: "The DPIA's annual review is due", body: `Review by ${last.due}.`, href: "/office/settings/data-protection?tab=dpia" });
  return { dpRequestsChased: due.length, dpiaReviewDue: reviewSoon };
}
