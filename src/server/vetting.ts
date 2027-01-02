import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { passport, type Passport, type PassportFacts, type PassportSite, type Template } from "@/domain/passport";
import { historyStarts } from "@/domain/screening";
import type { Item } from "@/domain/shift-eligibility";
import { addDays, localParts } from "@/domain/time";
import { documentTypes, findIssues, guessTemplate, stepLabel, suggestedTemplates, vettingCase, vettingSteps, type CaseStep, type StepState } from "@/domain/vetting";
import { action, inTenant } from "./action";
import { rulesFor, siteColumns, siteFacts } from "./eligibility";
import { HttpError, notFoundError, refuse } from "./errors";
import { notify, peopleCovering } from "./notify";
import { need, type Principal } from "./principal";
import { acceptUpload, uploadTarget } from "./storage";
import { scan } from "./scan";

const today = () => localParts(new Date()).date;
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const papers = ["licence", "training", "right-to-work", "screening", "induction", "restriction"];

// ------------------------------------------------------------------------------------------------------------------------------- Loading
const templateOf = (r: Record<string, unknown>): Template => ({ id: String(r.id), name: String(r.name), licenceType: String(r.licence_type), referencesNeeded: Number(r.references_needed), historyYears: Number(r.history_years), addressYears: Number(r.address_years), documents: (r.documents as string[]) ?? [], training: (r.training as string[]) ?? [], conditional: r.conditional === true, recheckMonths: Number(r.recheck_months), approval: r.approval === "two" ? "two" : "one" });
export async function loadTemplates(db: PoolClient, all = false): Promise<Template[]> {
  return (await db.query(`select * from screening_templates ${all ? "" : "where active"} order by name`)).rows.map(templateOf);
}
export async function loadSitesFor(db: PoolClient): Promise<PassportSite[]> {
  return (await db.query(`select ${siteColumns} from sites where active order by name`)).rows.map((s) => ({ id: s.id, name: s.name, ...siteFacts(s) }));
}
/** The people this person manages: administrators see everyone, others the people at their sites. */
const reach = (p: Principal, alias = "x") => (p.role === "administrator" ? "true" : `${alias}.site_ids && $R::uuid[]`);
const withReach = (p: Principal, sql: string, params: unknown[]) => { const n = params.length + 1; return { sql: sql.replaceAll("$R", `$${n}`), params: p.role === "administrator" ? params : [...params, p.siteIds] }; };

export type PersonRow = { id: string; display_name: string; stage: string; active: boolean; role: string; site_ids: string[]; template_id: string | null; job_title: string; email: string; phone: string; created_on: string };
export type Loaded = { person: PersonRow; facts: PassportFacts; passport: Passport };
/** Everything the passport needs for these people, read once however many there are. */
export async function passportsFor(db: PoolClient, p: Principal, ids: readonly string[]): Promise<Map<string, Loaded>> {
  if (!ids.length) return new Map();
  const people = (await db.query<PersonRow>("select id, display_name, stage, active, role, site_ids, template_id, job_title, email, phone, to_char(created_at, 'YYYY-MM-DD') as created_on from people where id = any($1::uuid[])", [ids])).rows;
  const items = (await db.query("select person_id, kind, title, status, data, site_id, to_char(expires_on, 'YYYY-MM-DD') as expires, (select to_char(max(c.checked_at), 'YYYY-MM-DD') from licence_checks c where c.item_id = items.id and c.result = 'active') as checked from items where person_id = any($1::uuid[]) and kind = any($2)", [ids, [...papers, "reference"]])).rows;
  const open = (await db.query("select person_id, severity from vetting_exceptions where person_id = any($1::uuid[]) and status = 'open'", [ids])).rows;
  const templates = await loadTemplates(db, true), active = await loadTemplates(db), sites = await loadSitesFor(db), rules = rulesFor(p.settings, (m) => p.has(m));
  const now = today(), out = new Map<string, Loaded>();
  for (const x of people) {
    const mine = items.filter((i) => i.person_id === x.id);
    const facts: PassportFacts = {
      name: x.display_name, stage: x.stage, active: x.active, guards: x.role === "officer",
      items: mine.filter((i) => i.kind !== "reference").map((i): Item => ({ kind: i.kind, title: i.title, status: i.status, data: i.data, siteId: i.site_id, expires: i.expires, checked: i.checked })),
      references: mine.filter((i) => i.kind === "reference").map((i) => ({ status: i.status })),
      openExceptions: open.filter((e) => e.person_id === x.id).map((e) => ({ severity: e.severity })),
      template: templates.find((t) => t.id === x.template_id) ?? null,
      sites: x.role === "administrator" ? [] : sites.filter((s) => x.site_ids.includes(s.id)),
    };
    out.set(x.id, { person: x, facts, passport: passport(facts, now, rules, active) });
  }
  return out;
}

async function personInReach(db: PoolClient, p: Principal, id: string): Promise<PersonRow> {
  const q = withReach(p, `select id, display_name, stage, active, role, site_ids, template_id, job_title, email, phone, to_char(created_at, 'YYYY-MM-DD') as created_on from people x where id = $1 and ${reach(p)}`, [id]);
  const x = (await db.query<PersonRow>(q.sql, q.params)).rows[0];
  if (!x) throw notFoundError("That person");
  return x;
}
const manager = (p: Principal) => need(p, "compliance.manage", "compliance");

export async function logEvent(db: PoolClient, org: string, personId: string, what: string, o: { step?: string; actor?: string | null; candidate?: boolean; detail?: object } = {}) {
  await db.query("insert into vetting_events (organisation_id, person_id, step, actor_id, by_candidate, what, detail) values ($1, $2, $3, $4, $5, $6, $7)", [org, personId, o.step ?? "", o.actor ?? null, o.candidate === true, what, JSON.stringify(o.detail ?? {})]);
}

// --------------------------------------------------------------------------------------------------------------------------- The case
export type CaseData = Awaited<ReturnType<typeof loadCase>>;
async function screeningItem(db: PoolClient, personId: string) {
  return (await db.query("select id, status, data, to_char(expires_on, 'YYYY-MM-DD') as expires from items where person_id = $1 and kind = 'screening' order by (status in ('open', 'conditional', 'limited', 'cleared')) desc, created_at desc limit 1", [personId])).rows[0] as { id: string; status: string; data: Record<string, unknown>; expires: string | null } | undefined;
}
export async function loadCase(db: PoolClient, p: Principal, x: PersonRow, loaded: Loaded) {
  const now = today();
  const references = (await db.query("select i.id, i.title, i.status, i.data, q.sent_at, q.reminders, q.answered_at from items i left join lateral (select * from reference_requests r where r.item_id = i.id order by r.sent_at desc limit 1) q on true where i.person_id = $1 and i.kind = 'reference' order by i.created_at", [x.id])).rows;
  const files = (await db.query("select f.id, f.doc_type, f.filename, f.mime, f.size_bytes::int, f.status, f.scan_result, f.review_note, f.created_at, f.link_id is not null as from_candidate, r.display_name as reviewer, f.reviewed_at from vetting_files f left join people r on r.id = f.reviewed_by where f.person_id = $1 and f.status <> 'uploading' order by f.created_at desc", [x.id])).rows;
  const addresses = (await db.query("select a.id, to_char(a.from_day, 'YYYY-MM-DD') as from, to_char(a.to_day, 'YYYY-MM-DD') as to, a.address, a.postcode, a.source, a.verified_at, v.display_name as verifier from address_history a left join people v on v.id = a.verified_by where a.person_id = $1 order by a.from_day desc", [x.id])).rows;
  const scr = await screeningItem(db, x.id);
  const employment = scr ? (await db.query("select h.id, to_char(h.from_day, 'YYYY-MM-DD') as from, to_char(h.to_day, 'YYYY-MM-DD') as to, h.activity, h.detail, h.verified_at, v.display_name as verifier from screening_history h left join people v on v.id = h.verified_by where h.item_id = $1 order by h.from_day desc", [scr.id])).rows : [];
  const exceptions = (await db.query("select e.*, r.display_name as reviewer from vetting_exceptions e left join people r on r.id = e.reviewer_id where e.person_id = $1 and e.status <> 'gone' order by (e.status = 'open') desc, case e.severity when 'high' then 0 when 'medium' then 1 else 2 end, e.created_at desc", [x.id])).rows;
  const manual = (await db.query("select s.*, to_char(s.due_on, 'YYYY-MM-DD') as due, o.display_name as owner_name, d.display_name as done_name from vetting_steps s left join people o on o.id = s.owner_id left join people d on d.id = s.done_by where s.person_id = $1", [x.id])).rows;
  const approvals = (await db.query("select distinct on (e.actor_id) a.display_name from vetting_events e join people a on a.id = e.actor_id where e.person_id = $1 and e.what = 'approved' and e.created_at > coalesce((select max(created_at) from vetting_events w where w.person_id = $1 and w.what = 'approval withdrawn'), '-infinity') order by e.actor_id", [x.id])).rows.map((r) => r.display_name as string);
  const steps: CaseStep[] = vettingCase({
    createdOn: x.created_on, template: loaded.facts.template, items: loaded.facts.items, references: references.map((r) => ({ status: r.status, data: r.data })),
    files: files.map((f) => ({ docType: f.doc_type, status: f.status })), addresses: addresses.map((a) => ({ from: a.from, to: a.to, verified: !!a.verified_at })),
    employment: employment.map((e) => ({ from: e.from, to: e.to, activity: e.activity, detail: e.detail, verified: !!e.verified_at })), screeningStarted: scr ? String(scr.data.startedOn ?? "") || null : null, historyFrom: scr?.data.historyFrom ? String(scr.data.historyFrom) : null,
    openExceptions: exceptions.filter((e) => e.status === "open").length, approvals,
    manual: Object.fromEntries(manual.map((m) => [m.step, { state: m.state as StepState, owner: m.owner_id, ownerName: m.owner_name, dueOn: m.due, delay: m.delay, note: m.note, doneAt: m.done_at, doneBy: m.done_name }])),
  }, now);
  const overdue = references.filter((r) => r.status === "requested" && r.sent_at && Date.parse(r.sent_at) < Date.now() - 10 * 86_400_000);
  const need = loaded.facts.template?.referencesNeeded ?? 0, received = references.filter((r) => ["received", "checked"].includes(r.status)).length;
  const refLine = `${references.filter((r) => r.status !== "to_request").length} reference${references.length === 1 ? "" : "s"} requested · ${received} received · ${overdue.length} overdue${need && received < need && !["cleared", "limited"].includes(scr?.status ?? "") ? " · blocked from full clearance" : ""}`;
  return { steps, references, refLine, files, addresses, employment, screening: scr ?? null, exceptions, approvals };
}

/** The whole passport page: readiness, the case, and what happened. Opening it is recorded. */
export const passportView = (p: Principal, id: string) => inTenant(p, async ({ db, audit }) => {
  manager(p);
  const x = await personInReach(db, p, id), loaded = (await passportsFor(db, p, [id])).get(id)!;
  const c = await loadCase(db, p, x, loaded);
  const [templates, links, messages, events, assists, views, owners] = await Promise.all([
    loadTemplates(db),
    db.query("select id, email, created_at, expires_at, last_seen_at, submitted_at, closed_at, reminders, details from vetting_links where person_id = $1 order by created_at desc limit 5", [id]).then((r) => r.rows),
    db.query("select m.id, m.from_candidate, m.body, m.created_at, a.display_name as author from vetting_messages m left join people a on a.id = m.author_id where m.person_id = $1 order by m.created_at", [id]).then((r) => r.rows),
    db.query("select e.id, e.step, e.what, e.detail, e.by_candidate, e.created_at, a.display_name as actor from vetting_events e left join people a on a.id = e.actor_id where e.person_id = $1 order by e.id desc limit 200", [id]).then((r) => r.rows),
    db.query("select s.id, s.kind, s.output, s.written_by, s.decision, s.reason, s.created_at, s.decided_at, a.display_name as asked, d.display_name as decided from vetting_assists s join people a on a.id = s.asked_by left join people d on d.id = s.decided_by where s.person_id = $1 order by s.created_at desc limit 20", [id]).then((r) => r.rows),
    db.query("select v.what, v.reason, v.created_at, w.display_name as viewer from sensitive_views v join people w on w.id = v.viewer_id where v.person_id = $1 order by v.id desc limit 50", [id]).then((r) => r.rows),
    db.query("select id, display_name as name from people where active and (role = 'administrator' or role = 'supervisor') order by display_name").then((r) => r.rows as { id: string; name: string }[]),
  ]);
  await audit("passport.viewed", { type: "person", id });
  return { x, loaded, ...c, templates, links, messages, events, assists, views, owners, guess: x.template_id ? null : guessTemplate(x.job_title, templates) };
});

/** The passport line for each of these people, for lists and the person page header. */
export const passportLines = (p: Principal, ids: readonly string[]) => inTenant(p, async ({ db }) => (p.has("compliance") ? passportsFor(db, p, ids) : new Map<string, Loaded>()));

// ------------------------------------------------------------------------------------------------------------------- Exceptions, synced
/** Runs the checks and files what they find. Decisions already made stay made; something that no longer applies is set aside. */
export async function syncIssues(db: PoolClient, org: string, personId: string): Promise<number> {
  const x = (await db.query("select id, display_name, email, phone, template_id from people where id = $1", [personId])).rows[0];
  if (!x) return 0;
  const template = x.template_id ? (await loadTemplates(db, true)).find((t) => t.id === x.template_id) ?? null : null;
  const items = (await db.query("select kind, title, status, data, site_id, to_char(expires_on, 'YYYY-MM-DD') as expires from items where person_id = $1 and kind = any($2)", [personId, papers])).rows.map((i): Item => ({ kind: i.kind, title: i.title, status: i.status, data: i.data, siteId: i.site_id, expires: i.expires }));
  const references = (await db.query("select id, status, data from items where person_id = $1 and kind = 'reference'", [personId])).rows;
  const scr = await screeningItem(db, personId);
  const employment = scr ? (await db.query("select to_char(from_day, 'YYYY-MM-DD') as from, to_char(to_day, 'YYYY-MM-DD') as to, activity, detail from screening_history where item_id = $1", [scr.id])).rows : [];
  const started = scr ? String(scr.data.startedOn ?? "") : "";
  const addresses = (await db.query("select to_char(from_day, 'YYYY-MM-DD') as from, to_char(to_day, 'YYYY-MM-DD') as to from address_history where person_id = $1", [personId])).rows;
  const files = (await db.query("select doc_type, status from vetting_files where person_id = $1", [personId])).rows.map((f) => ({ docType: f.doc_type, status: f.status }));
  const legal = (await db.query("select details->>'legalName' as n from vetting_links where person_id = $1 and details ? 'legalName' order by created_at desc limit 1", [personId])).rows[0]?.n ?? "";
  const others = (await db.query("select id, display_name as name, email, phone from people where id <> $1 and stage <> 'left' and (lower(email) = lower($2) or (length(regexp_replace($3, '\\D', '', 'g')) >= 10 and regexp_replace(phone, '\\D', '', 'g') = regexp_replace($3, '\\D', '', 'g')))", [personId, x.email, x.phone ?? ""])).rows;
  const found = findIssues({ name: x.display_name, email: x.email, phone: x.phone ?? "", legalName: legal, today: today(), template, employment, employmentWindow: started ? { from: historyStarts(started, scr?.data.historyFrom ? String(scr.data.historyFrom) : undefined), to: started } : null, addresses, references, items, files, others });
  let added = 0;
  for (const f of found) {
    const r = await db.query("insert into vetting_exceptions (organisation_id, person_id, code, fingerprint, severity, issue, evidence, recommended) values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (person_id, fingerprint) do update set status = 'open', evidence = excluded.evidence where vetting_exceptions.status = 'gone' returning id", [org, personId, f.code, f.fingerprint, f.severity, f.issue, f.evidence, f.recommended]);
    if (r.rowCount) { added += 1; await logEvent(db, org, personId, "flagged", { step: "exceptions", detail: { issue: f.issue } }); }
  }
  await db.query("update vetting_exceptions set status = 'gone' where person_id = $1 and source = 'rules' and status = 'open' and not (fingerprint = any($2))", [personId, found.map((f) => f.fingerprint)]);
  return added;
}

// ------------------------------------------------------------------------------------------------------------------------------ Actions
const templateInput = z.object({
  id: z.uuid().optional(), name: z.string().trim().min(2, "Give the template a name").max(80), licenceType: z.string().max(80).default(""),
  referencesNeeded: z.coerce.number().int().min(0).max(10).default(2), historyYears: z.coerce.number().int().min(1).max(10).default(5), addressYears: z.coerce.number().int().min(0).max(10).default(5),
  documents: z.array(z.enum(documentTypes)).max(10).default([]), training: z.preprocess((v) => (typeof v === "string" ? v.split(/[\n,]/) : v), z.array(z.string().trim().max(80)).max(20)).transform((a) => a.filter(Boolean)).default([]),
  conditional: z.boolean().default(false), recheckMonths: z.coerce.number().int().min(1).max(60).default(12), approval: z.enum(["one", "two"]).default("one"), active: z.boolean().default(true),
});
const templateSave = action(templateInput, async ({ p, db, audit }, i) => {
  manager(p);
  const args = [i.name, i.licenceType, i.referencesNeeded, i.historyYears, i.addressYears, i.documents, i.training, i.conditional, i.recheckMonths, i.approval, i.active];
  const r = i.id ? await db.query("update screening_templates set name = $2, licence_type = $3, references_needed = $4, history_years = $5, address_years = $6, documents = $7, training = $8, conditional = $9, recheck_months = $10, approval = $11, active = $12 where id = $1 returning id", [i.id, ...args])
    : await db.query("insert into screening_templates (name, licence_type, references_needed, history_years, address_years, documents, training, conditional, recheck_months, approval, active) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) on conflict (organisation_id, name) do nothing returning id", args);
  if (!r.rowCount) throw new HttpError(i.id ? 404 : 409, i.id ? "That template was not found" : "There is already a template with that name");
  await audit(i.id ? "screening_template.changed" : "screening_template.created", { type: "template", id: r.rows[0].id }, { name: i.name });
  return { id: r.rows[0].id };
});
const templateSuggested = action(z.object({}), async ({ p, db, audit }) => {
  manager(p);
  let n = 0;
  for (const t of suggestedTemplates) n += (await db.query("insert into screening_templates (name, licence_type, references_needed, history_years, address_years, documents, training, conditional, recheck_months, approval) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) on conflict (organisation_id, name) do nothing", [t.name, t.licenceType, t.referencesNeeded, t.historyYears, t.addressYears, t.documents, t.training, t.conditional, t.recheckMonths, t.approval])).rowCount ?? 0;
  await audit("screening_template.suggested_added", undefined, { added: n });
  return { added: n };
});
const templateAssign = action(z.object({ personIds: z.array(z.uuid()).min(1).max(500), templateId: z.uuid().nullable() }), async ({ p, db, audit }, i) => {
  manager(p);
  if (i.templateId && !(await db.query("select 1 from screening_templates where id = $1 and active", [i.templateId])).rowCount) throw notFoundError("That template");
  for (const id of i.personIds) {
    await personInReach(db, p, id);
    await db.query("update people set template_id = $2 where id = $1", [id, i.templateId]);
    await logEvent(db, p.organisationId, id, "template set", { actor: p.id, detail: { templateId: i.templateId } });
    await syncIssues(db, p.organisationId, id);
  }
  await audit("screening_template.assigned", undefined, { people: i.personIds.length, templateId: i.templateId });
});
const stepIds = vettingSteps.map((s) => s.id) as [string, ...string[]];
const stepSave = action(z.object({ personId: z.uuid(), step: z.enum(stepIds), ownerId: z.uuid().nullish(), dueOn: z.iso.date().or(z.literal("")).nullish(), delay: z.string().trim().max(500).default(""), note: z.string().trim().max(1000).default(""), state: z.enum(["todo", "waiting", "done", "not_needed"]).optional() }), async ({ p, db, audit }, i) => {
  manager(p);
  const x = await personInReach(db, p, i.personId);
  if (i.state && ["done", "not_needed"].includes(i.state) && !["identity", "address", "employment", "documents"].includes(i.step)) throw new HttpError(409, "This step finishes itself when the evidence is on file.");
  if (i.state && ["done", "not_needed"].includes(i.state) && i.note.length < 5) throw new HttpError(400, "Say what you checked, or why it is not needed", { issues: [{ path: "note", message: "Say what you checked, or why it is not needed" }] });
  if (i.ownerId && !(await db.query("select 1 from people where id = $1 and active", [i.ownerId])).rowCount) throw notFoundError("That person");
  const done = i.state && ["done", "not_needed"].includes(i.state);
  await db.query(`insert into vetting_steps (person_id, step, state, owner_id, due_on, delay, note, done_by, done_at) values ($1, $2, coalesce($3, 'todo'), $4, $5, $6, $7, $8, $9)
    on conflict (person_id, step) do update set state = coalesce($3, vetting_steps.state), owner_id = $4, due_on = $5, delay = $6, note = case when $3 is null then vetting_steps.note else $7 end, done_by = coalesce($8, vetting_steps.done_by), done_at = coalesce($9, vetting_steps.done_at), updated_at = now(), reminded_on = null`,
    [x.id, i.step, i.state ?? null, i.ownerId ?? null, i.dueOn || null, i.delay, i.note, done ? p.id : null, done ? new Date() : null]);
  await logEvent(db, p.organisationId, x.id, i.state ? `marked ${i.state === "not_needed" ? "not needed" : i.state}` : "step updated", { step: i.step, actor: p.id, detail: { owner: i.ownerId ?? null, due: i.dueOn || null, delay: i.delay || undefined, note: i.note || undefined } });
  if (i.ownerId && i.ownerId !== p.id) await notify(db, p.organisationId, [i.ownerId], { title: `Vetting step for ${x.display_name}`, body: `${stepLabel(i.step)}${i.dueOn ? `, due ${i.dueOn}` : ""}`, href: `/office/people/${x.id}?tab=vetting` });
  await audit("vetting.step", { type: "person", id: x.id }, { step: i.step, state: i.state });
});
/** Supervisor approval. Nobody approves their own file; a template can ask for two different people. */
const approve = action(z.object({ personId: z.uuid(), withdraw: z.boolean().default(false), note: z.string().trim().max(500).default("") }), async ({ p, db, audit }, i) => {
  manager(p);
  const x = await personInReach(db, p, i.personId);
  if (x.id === p.id) throw refuse("Someone else has to approve your own vetting");
  if (!["administrator", "supervisor"].includes(p.role)) throw refuse("A supervisor or administrator approves vetting");
  await logEvent(db, p.organisationId, x.id, i.withdraw ? "approval withdrawn" : "approved", { step: "approval", actor: p.id, detail: { note: i.note || undefined } });
  await audit(i.withdraw ? "vetting.approval_withdrawn" : "vetting.approved", { type: "person", id: x.id });
});
const decide = action(z.object({ id: z.uuid(), to: z.enum(["resolved", "accepted", "dismissed"]), reason: z.string().trim().min(5, "Say what you found, or why").max(500) }), async ({ p, db, audit }, i) => {
  manager(p);
  const e = (await db.query("select * from vetting_exceptions where id = $1 for update", [i.id])).rows[0];
  if (!e) throw notFoundError("That item");
  await personInReach(db, p, e.person_id);
  if (e.person_id === p.id) throw refuse("Someone else has to decide items in your own file");
  if (e.status !== "open") throw new HttpError(409, "That has already been decided");
  await db.query("update vetting_exceptions set status = $2, reason = $3, reviewer_id = $4, decided_at = now() where id = $1", [i.id, i.to, i.reason, p.id]);
  await logEvent(db, p.organisationId, e.person_id, `exception ${i.to}`, { step: "exceptions", actor: p.id, detail: { issue: e.issue, reason: i.reason } });
  await audit("vetting.exception_decided", { type: "person", id: e.person_id }, { code: e.code, to: i.to });
});
const recheck = action(z.object({ personId: z.uuid() }), async ({ p, db }, i) => { manager(p); await personInReach(db, p, i.personId); return { added: await syncIssues(db, p.organisationId, i.personId) }; });

const addressInput = z.object({ personId: z.uuid(), from: z.iso.date("Enter the date they moved in"), to: z.iso.date().or(z.literal("")).default(""), address: z.string().trim().min(3, "Enter the address").max(300), postcode: z.string().trim().max(12).default("") });
const addressAdd = action(addressInput, async ({ p, db, audit }, i) => {
  manager(p);
  const x = await personInReach(db, p, i.personId);
  if (i.to && i.to < i.from) throw new HttpError(400, "They must have moved out after they moved in", { issues: [{ path: "to", message: "They must have moved out after they moved in" }] });
  await db.query("insert into address_history (person_id, from_day, to_day, address, postcode) values ($1, $2, $3, $4, $5)", [x.id, i.from, i.to || null, i.address, i.postcode.toUpperCase()]);
  await logEvent(db, p.organisationId, x.id, "address added", { step: "address", actor: p.id });
  await syncIssues(db, p.organisationId, x.id);
  await audit("vetting.address_added", { type: "person", id: x.id });
});
const addressMark = action(z.object({ id: z.uuid(), to: z.enum(["verified", "removed"]) }), async ({ p, db, audit }, i) => {
  manager(p);
  const a = (await db.query("select person_id from address_history where id = $1", [i.id])).rows[0];
  if (!a) throw notFoundError("That address");
  await personInReach(db, p, a.person_id);
  if (a.person_id === p.id) throw refuse("Someone else has to check your own history");
  if (i.to === "verified") await db.query("update address_history set verified_by = $2, verified_at = now() where id = $1", [i.id, p.id]); else await db.query("delete from address_history where id = $1", [i.id]);
  await logEvent(db, p.organisationId, a.person_id, i.to === "verified" ? "address checked" : "address removed", { step: "address", actor: p.id });
  await syncIssues(db, p.organisationId, a.person_id);
  await audit(`vetting.address_${i.to}`, { type: "person", id: a.person_id });
});

/** A secure page for the person: they fill in their history, referees and declarations, and upload documents. Only the link's hash is kept. */
export const portalLink = (org: string, secret: string) => `${process.env.PUBLIC_URL ?? ""}/vetting/${org}.${secret}`;
export async function mailCandidate(db: PoolClient, org: string, to: string, name: string, company: string, url: string, reminder: boolean) {
  await db.query("insert into outbox (organisation_id, channel, payload) values ($1, 'email', $2)", [org, JSON.stringify({ to, subject: `${reminder ? "Reminder: " : ""}Your vetting for ${company}`, kind: "Vetting", guest: true, name, heading: reminder ? "Your vetting is not finished yet" : `${company} needs a few details from you`,
    text: `To finish your vetting, ${company} needs your address and work history, your referees and some documents.\n\nYou can do it on your phone, a bit at a time: everything is saved as you go. The link is yours alone and works for 30 days.\n\nIf you did not expect this, ignore this email.`, action: "Open your vetting page", link: url })]);
}
const linkSend = action(z.object({ personId: z.uuid(), email: z.email("Enter their email address").optional() }), async ({ p, db, audit }, i) => {
  manager(p);
  const x = await personInReach(db, p, i.personId);
  const to = i.email ?? x.email;
  if (!z.email().safeParse(to).success) throw new HttpError(400, "Add their email address first");
  const secret = randomBytes(24).toString("base64url");
  await db.query("update vetting_links set closed_at = now() where person_id = $1 and closed_at is null", [x.id]);
  await db.query("insert into vetting_links (person_id, token_hash, email, created_by, expires_at) values ($1, $2, $3, $4, now() + interval '30 days')", [x.id, hash(secret), to, p.id]);
  const url = portalLink(p.organisationId, secret);
  await mailCandidate(db, p.organisationId, to, x.display_name, p.organisationName, url, false);
  await logEvent(db, p.organisationId, x.id, "vetting page sent", { actor: p.id, detail: { to } });
  await audit("vetting.link_sent", { type: "person", id: x.id });
  return { url };
});
const linkClose = action(z.object({ personId: z.uuid() }), async ({ p, db, audit }, i) => {
  manager(p);
  const x = await personInReach(db, p, i.personId);
  await db.query("update vetting_links set closed_at = now() where person_id = $1 and closed_at is null", [x.id]);
  await logEvent(db, p.organisationId, x.id, "vetting page closed", { actor: p.id });
  await audit("vetting.link_closed", { type: "person", id: x.id });
});
const reply = action(z.object({ personId: z.uuid(), body: z.string().trim().min(1, "Write a reply").max(2000) }), async ({ p, db, audit }, i) => {
  manager(p);
  const x = await personInReach(db, p, i.personId);
  await db.query("insert into vetting_messages (person_id, from_candidate, author_id, body) values ($1, false, $2, $3)", [x.id, p.id, i.body]);
  const l = (await db.query("select email from vetting_links where person_id = $1 and closed_at is null and expires_at > now() order by created_at desc limit 1", [x.id])).rows[0];
  if (l) await db.query("insert into outbox (organisation_id, channel, payload) values ($1, 'email', $2)", [p.organisationId, JSON.stringify({ to: l.email, subject: `A reply about your vetting for ${p.organisationName}`, kind: "Vetting", guest: true, name: x.display_name, heading: "You have a reply", text: `${p.organisationName} has answered your question. Open your vetting page to read it.`, action: "", link: "" })]);
  await audit("vetting.replied", { type: "person", id: x.id });
});

// Files --------------------------------------------------------------------------------------------------------------------------------
export const vettingMimes = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
export const fileMeta = z.object({ id: z.uuid(), filename: z.string().trim().min(1).max(200), mime: z.enum(vettingMimes, "Send a photo or a PDF"), size: z.number().int().positive().max(15 * 1024 * 1024, "Files can be up to 15 MB"), sha256: z.string().regex(/^[0-9a-f]{64}$/), docType: z.enum(documentTypes) });
export async function beginFile(db: PoolClient, org: string, personId: string, i: z.output<typeof fileMeta>, by: { person?: string; link?: string }, localUrl: string) {
  const known = (await db.query("select status, object_key, person_id from vetting_files where id = $1", [i.id])).rows[0];
  if (known && known.person_id !== personId) throw new HttpError(409, "Send it again");
  if (known && known.status !== "uploading") return { done: true };
  const key = `vetting/${org}/${personId}/${i.id}`;
  if (!known) await db.query("insert into vetting_files (id, person_id, doc_type, filename, mime, size_bytes, sha256, object_key, uploaded_by, link_id) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)", [i.id, personId, i.docType, i.filename, i.mime, i.size, i.sha256, key, by.person ?? null, by.link ?? null]);
  return { upload: await uploadTarget(key, i.mime, i.size, localUrl) };
}
/** Checks the file arrived unchanged, then has it virus checked. Nobody can open it until it is clean. */
export async function finishFile(run: <T>(work: (db: PoolClient) => Promise<T>) => Promise<T>, id: string, owner: { person?: string; link?: string }): Promise<string> {
  const f = await run(async (db) => (await db.query("select * from vetting_files where id = $1 and (uploaded_by = $2 or link_id = $3)", [id, owner.person ?? null, owner.link ?? null])).rows[0]);
  if (!f) throw notFoundError("That upload");
  if (f.status !== "uploading") return f.status;
  const problem = await acceptUpload(f.object_key, "documents", { sha256: f.sha256, size: Number(f.size_bytes), mime: f.mime });
  if (problem) { await run((db) => db.query("update vetting_files set status = 'failed', scan_result = $2 where id = $1", [id, problem])); throw new HttpError(409, `${problem}. Send it again.`); }
  await run((db) => db.query("update vetting_files set status = 'checking' where id = $1 and status = 'uploading'", [id]));
  const verdict = await scan("documents", f.object_key);
  return run(async (db) => {
    if (!verdict) { await db.query("update vetting_files set scan_attempts = scan_attempts + 1 where id = $1", [id]); return "checking"; }
    await db.query("update vetting_files set status = $2, scan_result = $3, scanned_at = now(), scan_attempts = scan_attempts + 1 where id = $1 and status = 'checking'", [id, verdict.clean ? "clean" : "blocked", verdict.found]);
    await logEvent(db, f.organisation_id, f.person_id, verdict.clean ? "document received" : "document stopped by virus check", { step: "documents", actor: owner.person ?? null, candidate: !!owner.link, detail: { type: f.doc_type } });
    if (verdict.clean && owner.link) await notifyReviewers(db, f.organisation_id, f.person_id, `New vetting document: ${f.doc_type}`);
    return verdict.clean ? "clean" : "blocked";
  }).then((status) => { if (status === "blocked") throw new HttpError(409, "This file was stopped by the virus check"); return status; });
}
export async function notifyReviewers(db: PoolClient, org: string, personId: string, title: string) {
  const x = (await db.query("select display_name, site_ids from people where id = $1", [personId])).rows[0];
  const owners = (await db.query("select distinct owner_id from vetting_steps where person_id = $1 and owner_id is not null", [personId])).rows.map((r) => r.owner_id as string);
  const who = owners.length ? owners : [...new Set([...(await peopleCovering(db, null, ["administrator"])), ...(x?.site_ids?.[0] ? await peopleCovering(db, x.site_ids[0], ["supervisor"]) : [])])];
  await notify(db, org, who, { title, body: x?.display_name ?? "", href: `/office/people/${personId}?tab=vetting` });
}
/** Every minute, with the chat files: vetting documents still waiting for the scanner. */
export async function sweepVettingScans(db: PoolClient): Promise<number> {
  const waiting = (await db.query("select id, object_key from vetting_files where status = 'checking' and created_at > now() - interval '1 day' order by created_at limit 20")).rows as { id: string; object_key: string }[];
  for (const f of waiting) { const v = await scan("documents", f.object_key); if (v) await db.query("update vetting_files set status = $2, scan_result = $3, scanned_at = now() where id = $1 and status = 'checking'", [f.id, v.clean ? "clean" : "blocked", v.found]); else await db.query("update vetting_files set scan_attempts = scan_attempts + 1 where id = $1", [f.id]); }
  await db.query("update vetting_files set status = 'failed', scan_result = 'Could not be checked' where status = 'checking' and created_at <= now() - interval '1 day'");
  return waiting.length;
}
const fileBegin = action(fileMeta.extend({ personId: z.uuid() }), async ({ p, db }, i) => {
  manager(p);
  const x = await personInReach(db, p, i.personId);
  return beginFile(db, p.organisationId, x.id, i, { person: p.id }, `/api/files/local/${i.id}`);
});
export const completeVettingFile = (p: Principal, id: string) => finishFile((work) => inTenant(p, ({ db }) => work(db)), id, { person: p.id }).then((status) => ({ status }));
const fileReview = action(z.object({ id: z.uuid(), to: z.enum(["accepted", "rejected"]), note: z.string().trim().max(500).default("") }), async ({ p, db, audit }, i) => {
  manager(p);
  const f = (await db.query("select * from vetting_files where id = $1 for update", [i.id])).rows[0];
  if (!f) throw notFoundError("That document");
  const x = await personInReach(db, p, f.person_id);
  if (x.id === p.id) throw refuse("Someone else has to check your own documents");
  if (!["clean", "accepted", "rejected"].includes(f.status)) throw new HttpError(409, "That document cannot be reviewed until it has passed the virus check");
  if (i.to === "rejected" && i.note.length < 5) throw new HttpError(400, "Tell them what is wrong, so they can send it again", { issues: [{ path: "note", message: "Tell them what is wrong, so they can send it again" }] });
  await db.query("update vetting_files set status = $2, review_note = $3, reviewed_by = $4, reviewed_at = now() where id = $1", [i.id, i.to, i.note, p.id]);
  await logEvent(db, p.organisationId, x.id, i.to === "accepted" ? "document accepted" : "document rejected", { step: "documents", actor: p.id, detail: { type: f.doc_type, note: i.note || undefined } });
  await syncIssues(db, p.organisationId, x.id);
  await audit(`vetting.file_${i.to}`, { type: "person", id: x.id }, { file: i.id, type: f.doc_type });
});
/** Opening an identity document or other vetting file needs a reason, and the reason is kept. */
export const openVettingFile = (p: Principal, id: string, reason: string) => inTenant(p, async ({ db, audit }) => {
  manager(p);
  if (reason.trim().length < 5) throw new HttpError(400, "Say why you are opening it");
  const f = (await db.query("select * from vetting_files where id = $1", [id])).rows[0];
  if (!f) throw notFoundError("That document");
  await personInReach(db, p, f.person_id);
  if (!["clean", "accepted", "rejected"].includes(f.status)) throw new HttpError(409, f.status === "blocked" ? "This file was stopped by the virus check" : "This file is still being checked");
  await db.query("insert into sensitive_views (person_id, viewer_id, what, reason) values ($1, $2, $3, $4)", [f.person_id, p.id, `${f.doc_type}: ${f.filename}`, reason.trim().slice(0, 300)]);
  await audit("vetting.file_opened", { type: "person", id: f.person_id }, { file: id });
  return f as { object_key: string; filename: string; mime: string };
});

/** Several people at once: send their vetting pages, start a recheck, or give them a template. */
const bulk = action(z.object({ personIds: z.array(z.uuid()).min(1, "Choose someone first").max(200), what: z.enum(["send-links", "start-recheck"]), ownerId: z.uuid().nullish(), dueOn: z.iso.date().or(z.literal("")).nullish() }), async (ctx, i) => {
  const { p, db, audit } = ctx;
  manager(p);
  let done = 0;
  for (const id of i.personIds) {
    const x = await personInReach(db, p, id);
    if (i.what === "send-links") { if (z.email().safeParse(x.email).success) { await linkSend.run(ctx, { personId: id } as never); done += 1; } continue; }
    await db.query("insert into vetting_steps (person_id, step, state, owner_id, due_on) values ($1, 'recheck', 'waiting', $2, $3) on conflict (person_id, step) do update set state = 'waiting', owner_id = $2, due_on = $3, updated_at = now(), reminded_on = null", [id, i.ownerId ?? null, i.dueOn || null]);
    await logEvent(db, p.organisationId, id, "recheck started", { step: "recheck", actor: p.id });
    done += 1;
  }
  if (i.what === "start-recheck" && i.ownerId && i.ownerId !== p.id) await notify(db, p.organisationId, [i.ownerId], { title: `${done} vetting recheck${done === 1 ? "" : "s"} to do`, href: "/office/passports" });
  await audit(`vetting.bulk_${i.what}`, undefined, { people: done });
  return { done };
});
export const vettingActions = { "screening_template.save": templateSave, "screening_template.suggested": templateSuggested, "screening_template.assign": templateAssign, "vetting.step": stepSave, "vetting.approve": approve, "vetting.decide": decide, "vetting.recheck": recheck, "address.add": addressAdd, "address.mark": addressMark, "vetting.link": linkSend, "vetting.link_close": linkClose, "vetting.reply": reply, "vetting.file": fileBegin, "vetting.file_review": fileReview, "vetting.bulk": bulk };

// ------------------------------------------------------------------------------------------------------------------- Each morning
/** Reminders to people who have not finished their vetting page, and to owners of late steps; the checks run again for open cases. */
export async function chaseVetting(db: PoolClient, org: string): Promise<Record<string, number>> {
  const company = (await db.query("select legal_name from organisations where id = $1", [org])).rows[0]?.legal_name ?? "";
  const links = (await db.query("select l.id, l.email, l.person_id, x.display_name from vetting_links l join people x on x.id = l.person_id where l.closed_at is null and l.submitted_at is null and l.expires_at > now() and l.reminders < 3 and coalesce(l.reminded_at, l.created_at) < now() - interval '3 days'")).rows;
  for (const l of links) {
    const secret = randomBytes(24).toString("base64url");
    await db.query("update vetting_links set token_hash = $2, reminders = reminders + 1, reminded_at = now() where id = $1", [l.id, hash(secret)]);
    await mailCandidate(db, org, l.email, l.display_name, company, portalLink(org, secret), true);
    await logEvent(db, org, l.person_id, "reminder sent to candidate");
  }
  const late = (await db.query("select s.person_id, s.step, s.owner_id, x.display_name from vetting_steps s join people x on x.id = s.person_id where s.due_on < current_date and s.state in ('todo', 'waiting') and s.owner_id is not null and (s.reminded_on is null or s.reminded_on < current_date - 2)")).rows;
  for (const s of late) {
    await notify(db, org, [s.owner_id], { title: `Late vetting step for ${s.display_name}`, body: stepLabel(s.step), href: `/office/people/${s.person_id}?tab=vetting` });
    await db.query("update vetting_steps set reminded_on = current_date where person_id = $1 and step = $2", [s.person_id, s.step]);
  }
  let flagged = 0;
  for (const x of (await db.query("select id from people where stage in ('applicant', 'onboarding', 'active') and (template_id is not null or exists (select 1 from items i where i.person_id = people.id and i.kind = 'screening' and i.status in ('open', 'conditional')))")).rows) flagged += await syncIssues(db, org, x.id);
  return { candidateReminders: links.length, lateSteps: late.length, flagged };
}

// ----------------------------------------------------------------------------------------------------------- The command centre
const reasonArea = (text: string): string => /right.to.work/i.test(text) ? "Right to work" : /SIA|licen[cs]e/i.test(text) ? "SIA licence" : /training|refresher/i.test(text) ? "Training" : /screening|conditional|vetting/i.test(text) ? "Vetting" : /reference/i.test(text) ? "References" : /review|file/i.test(text) ? "To review" : /restriction|may not|Cannot|Must|allows up to/i.test(text) ? "Restrictions" : "Other";
export const complianceBoard = (p: Principal) => inTenant(p, async ({ db }) => {
  manager(p);
  const now = today();
  const q = withReach(p, `select id from people x where stage in ('applicant', 'onboarding', 'active') and ${reach(p)}`, []);
  const ids = (await db.query(q.sql, q.params)).rows.map((r) => r.id as string);
  const all = [...(await passportsFor(db, p, ids)).values()];
  const staff = all.filter((l) => l.person.stage !== "applicant");
  const by = (s: string) => all.filter((l) => l.passport.status === s);
  const issues = all.filter((l) => !["ready"].includes(l.passport.status)), areas = new Map<string, Set<string>>();
  for (const l of issues) for (const r of l.passport.reasons.filter((r) => r.tone !== "cond" || l.passport.status === "restricted")) { const a = reasonArea(r.text); areas.set(a, (areas.get(a) ?? new Set()).add(l.person.id)); }
  const expiries = (await db.query(withReach(p, `select i.kind, i.title, to_char(i.expires_on, 'YYYY-MM-DD') as expires, x.id as person_id, x.display_name as person, (i.expires_on - current_date) as days from items i join people x on x.id = i.person_id
    where x.stage in ('onboarding', 'active') and i.kind in ('right-to-work', 'licence', 'training', 'screening') and i.status in ('valid', 'cleared', 'limited') and i.expires_on between current_date and current_date + 90 and ${reach(p)} order by i.expires_on`, []).sql, withReach(p, "", []).params)).rows;
  const steps = (await db.query(withReach(p, `select s.person_id, s.step, to_char(s.due_on, 'YYYY-MM-DD') as due, o.display_name as owner, x.display_name as person from vetting_steps s join people x on x.id = s.person_id left join people o on o.id = s.owner_id where s.due_on < current_date and s.state in ('todo', 'waiting') and ${reach(p)} order by s.due_on`, []).sql, withReach(p, "", []).params)).rows;
  const refs = (await db.query(withReach(p, `select i.id, i.title as referee, i.status, x.id as person_id, x.display_name as person, q.sent_at, q.reminders from items i join people x on x.id = i.person_id left join lateral (select * from reference_requests r where r.item_id = i.id order by r.sent_at desc limit 1) q on true where i.kind = 'reference' and i.status in ('to_request', 'requested') and x.stage <> 'left' and ${reach(p)} order by q.sent_at nulls first`, []).sql, withReach(p, "", []).params)).rows;
  const docs = (await db.query(withReach(p, `select f.id, f.doc_type, f.created_at, x.id as person_id, x.display_name as person from vetting_files f join people x on x.id = f.person_id where f.status = 'clean' and ${reach(p)} order by f.created_at`, []).sql, withReach(p, "", []).params)).rows;
  const unchecked = (await db.query(withReach(p, `select i.id, i.kind, i.title, x.id as person_id, x.display_name as person from items i join people x on x.id = i.person_id where i.kind in ('licence', 'right-to-work', 'training', 'induction') and i.status = 'unchecked' and x.stage <> 'left' and ${reach(p)} order by i.created_at limit 200`, []).sql, withReach(p, "", []).params)).rows;
  const exceptions = (await db.query(withReach(p, `select e.id, e.severity, e.issue, x.id as person_id, x.display_name as person from vetting_exceptions e join people x on x.id = e.person_id where e.status = 'open' and ${reach(p)} order by case e.severity when 'high' then 0 when 'medium' then 1 else 2 end, e.created_at limit 200`, []).sql, withReach(p, "", []).params)).rows;

  // Sites and contracts: who covering each site cannot work there, and shifts in the next fortnight given to someone who cannot.
  const sites = await loadSitesFor(db), mineSites = sites.filter((s) => p.role === "administrator" || p.siteIds.includes(s.id));
  const upcoming = (await db.query("select id, site_id, person_id, starts_at from shifts where status in ('draft', 'scheduled') and starts_at between now() and now() + interval '14 days' and person_id is not null and site_id = any($1::uuid[])", [mineSites.map((s) => s.id)])).rows;
  const siteRisk = mineSites.map((s) => {
    const here = staff.filter((l) => l.facts.sites.some((x) => x.id === s.id)), fits = here.map((l) => ({ l, fit: l.passport.sites.find((x) => x.id === s.id)! }));
    const cannot = fits.filter((f) => f.fit.tone === "bad"), atRisk = upcoming.filter((u) => u.site_id === s.id && cannot.some((c) => c.l.person.id === u.person_id));
    const heat = Object.fromEntries(["right-to-work", "licence", "screening", "training", "restrictions"].map((a) => [a, here.filter((l) => l.passport.areas.some((x) => x.id === a && ["bad", "warn"].includes(x.state))).length]));
    const expiring = here.filter((l) => l.facts.items.some((i) => ["licence", "right-to-work", "screening"].includes(i.kind) && ["valid", "cleared", "limited"].includes(i.status) && i.expires && i.expires >= now && i.expires <= addDays(now, 90))).length;
    return { id: s.id, name: s.name, people: here.length, cannot: cannot.length, shiftsAtRisk: atRisk.length, heat, expiring, cover: here.length ? Math.round(((here.length - cannot.length) / here.length) * 100) : 100 };
  });
  const contracts = p.has("clients") ? (await db.query("select id, title as client, site_id from items where kind = 'contract' and status = 'active'")).rows.map((k) => ({ client: k.client as string, site: mineSites.find((s) => s.id === k.site_id)?.name ?? "", risk: siteRisk.find((s) => s.id === k.site_id) })).filter((k) => k.risk) : [];

  // How long clearing takes, where it waits, and who drops out.
  const clear = (await db.query(withReach(p, `select avg(extract(epoch from (v.created_at - i.created_at)) / 86400)::numeric(6,1) as days, count(*)::int as n from items i join people x on x.id = i.person_id join lateral (select min(created_at) as created_at from item_versions w where w.item_id = i.id and w.status = 'cleared') v on v.created_at is not null where i.kind = 'screening' and i.created_at > now() - interval '12 months' and ${reach(p)}`, []).sql, withReach(p, "", []).params)).rows[0];
  const waitingSteps = new Map<string, number>(), owners = new Map<string, number>();
  for (const s of steps) { waitingSteps.set(stepLabel(s.step), (waitingSteps.get(stepLabel(s.step)) ?? 0) + 1); owners.set(s.owner ?? "Nobody", (owners.get(s.owner ?? "Nobody") ?? 0) + 1); }
  const funnel = (await db.query("select count(*)::int as applied, count(*) filter (where status = 'declined')::int as declined, count(*) filter (where status = 'progressed')::int as progressed from items where kind = 'application' and created_at > now() - interval '12 months'")).rows[0];
  const links = (await db.query("select count(*)::int as sent, count(*) filter (where submitted_at is not null)::int as finished, count(*) filter (where submitted_at is null and (closed_at is not null or expires_at < now()))::int as abandoned from vetting_links where created_at > now() - interval '12 months'")).rows[0];
  const leftAsApplicant = (await db.query("select count(*)::int as n from people where stage = 'left' and starts_on is null")).rows[0].n;

  // The next three months: when papers run out for people who work each site, week by week.
  const weeks = Array.from({ length: 13 }, (_, k) => addDays(now, k * 7));
  const forecast = weeks.map((w) => ({ week: w, count: expiries.filter((e) => e.expires >= w && e.expires < addDays(w, 7) && e.kind !== "training").length }));

  return {
    counts: Object.fromEntries(["ready", "restricted", "expiring", "pending", "review", "blocked"].map((s) => [s, by(s).length])), total: all.length,
    lists: Object.fromEntries(["blocked", "review", "pending", "restricted", "expiring"].map((s) => [s, by(s).map((l) => ({ id: l.person.id, name: l.person.display_name, summary: l.passport.summary, template: l.facts.template?.name ?? null }))])),
    drill: { people: issues.length, areas: [...areas].map(([area, set]) => ({ area, n: set.size })).sort((a, b) => b.n - a.n) },
    conditional: all.filter((l) => l.passport.deployment === "conditional").map((l) => ({ id: l.person.id, name: l.person.display_name, summary: l.passport.summary })),
    expiries: { list: expiries, in30: expiries.filter((e) => e.days <= 30).length, in60: expiries.filter((e) => e.days > 30 && e.days <= 60).length, in90: expiries.filter((e) => e.days > 60).length },
    steps, refs, docs, unchecked, exceptions, siteRisk, contracts,
    speed: { avgDays: clear?.days ? Number(clear.days) : null, cleared: clear?.n ?? 0, waiting: [...waitingSteps].map(([step, n]) => ({ step, n })), owners: [...owners].map(([owner, n]) => ({ owner, n })).sort((a, b) => b.n - a.n) },
    dropOff: { ...funnel, ...links, leftAsApplicant },
    forecast,
    noTemplate: staff.filter((l) => !l.person.template_id).length,
    templates: await loadTemplates(db, true),
  };
});

/** Everything the evidence trail shows for one person, in order, ready to print for an auditor or a client's assessor. */
export const auditReport = (p: Principal, id: string) => inTenant(p, async ({ db, audit }) => {
  manager(p);
  const x = await personInReach(db, p, id), loaded = (await passportsFor(db, p, [id])).get(id)!, c = await loadCase(db, p, x, loaded);
  const versions = (await db.query("select i.kind, i.reference, i.title, v.version, v.status, v.reason, v.created_at, w.display_name as who from item_versions v join items i on i.id = v.item_id left join people w on w.id = v.changed_by where i.person_id = $1 and i.kind = any($2) order by v.created_at", [id, [...papers, "reference"]])).rows;
  const checks = (await db.query("select i.title, c.result, c.source, c.checked_at, w.display_name as who from licence_checks c join items i on i.id = c.item_id left join people w on w.id = c.checked_by where i.person_id = $1 order by c.checked_at", [id])).rows;
  const events = (await db.query("select e.step, e.what, e.detail, e.by_candidate, e.created_at, a.display_name as actor from vetting_events e left join people a on a.id = e.actor_id where e.person_id = $1 order by e.id", [id])).rows;
  const assists = (await db.query("select s.kind, s.written_by, s.decision, s.reason, s.created_at, s.decided_at, d.display_name as decided from vetting_assists s left join people d on d.id = s.decided_by where s.person_id = $1 order by s.created_at", [id])).rows;
  await audit("passport.report", { type: "person", id });
  return { x, loaded, ...c, versions, checks, events, assists, at: new Date() };
});

/** Screening templates, whether each is in use, and how many people each one covers. */
export const templatesView = (p: Principal) => inTenant(p, async ({ db }) => {
  manager(p);
  const templates = await loadTemplates(db, true), active = new Set((await db.query("select id from screening_templates where active")).rows.map((r) => r.id as string));
  const counts = (await db.query("select template_id, count(*)::int as n from people where template_id is not null and stage <> 'left' group by template_id")).rows;
  return templates.map((t) => ({ ...t, active: active.has(t.id), people: counts.find((c) => c.template_id === t.id)?.n ?? 0 }));
});

/** An officer's own passport: their status in plain words, what to renew and when, and what the office is still waiting for. Never the office's notes. */
export const myPassport = (p: Principal) => inTenant(p, async ({ db }) => {
  if (!p.has("compliance")) return null;
  const l = (await passportsFor(db, p, [p.id])).get(p.id);
  if (!l) return null;
  const link = (await db.query("select 1 from vetting_links where person_id = $1 and closed_at is null and expires_at > now() and submitted_at is null", [p.id])).rowCount;
  // Their own passport in full, less anything only the office should see: sites they do not cover, and the content of screening.
  const mine = new Set(p.sites.map((s) => s.id)), kinds = ["right-to-work", "licence", "training", "screening", "induction"];
  const papers = l.facts.items.filter((i) => kinds.includes(i.kind) && i.status !== "withdrawn").map((i) => ({ kind: i.kind, title: i.title, status: i.status, expires: i.expires })).sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind) || (a.expires ?? "9").localeCompare(b.expires ?? "9"));
  return { status: l.passport.status, reasons: l.passport.reasons.map((r) => r.text), nextReview: l.passport.nextReview, roles: l.passport.eligibleRoles, restrictions: l.passport.restrictions, waitingOnYou: !!link,
    summary: l.passport.summary, deployment: l.passport.deployment, areas: l.passport.areas, sites: l.passport.sites.filter((x) => mine.has(x.id)), sia: l.passport.sia, papers, template: l.facts.template?.name ?? null };
});
