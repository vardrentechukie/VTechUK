import "server-only";
import type { PoolClient } from "pg";
import { z } from "zod";
import { movesFor, recordStatuses, type RecordStatus } from "@/domain/lifecycle";
import { nextDueAt } from "@/domain/lone-worker";
import { check, unansweredIn, type FormQuestion, type SentForm } from "@/domain/forms";
import { acceptedTime, amendRecordInput, createRecordInput, recordTypes, typeDef, type RecordType } from "@/domain/record-input";
import { statementDeclaration } from "@/domain/grading";
import { incidentTime, unanswered, whole, type IncidentDetails, type IncidentKind } from "@/domain/incident";
import { timeText, whenText } from "@/domain/time";
import { incidentArrived, incidentTypes } from "./incidents";
import { action, inTenant, newReference, writeAudit, type Ctx } from "./action";
import { HttpError, notFoundError, refuse } from "./errors";
import { notify, peopleCovering } from "./notify";
import { postEmergency } from "./chat";
import { need, type Principal } from "./principal";

export type RecordRow = {
  id: string; reference: string; type: RecordType; title: string; body: string; status: RecordStatus; sensitivity: string; priority: "normal" | "high" | "critical";
  site_id: string | null; site_name: string | null; author_id: string; author_name: string; assignee_name: string | null;
  occurred_at: Date; due_at: Date | null; interval_minutes: number | null; version: number; updated_at: Date; data: { details?: IncidentDetails; discreet?: boolean; grading?: { source: string; information: string; handling: string }; form?: SentForm }; acknowledged_at: Date | null; resolved_at: Date | null; hold_at: Date | null; hold_reason: string | null;
};

/**
 * What a person may read, as SQL over alias r. Your own records, always. Otherwise a role above officer, on a site you cover (or with no site),
 * and for medical or intelligence records the personal clearance as well.
 */
export function visible(p: Principal, first: number): { sql: string; params: unknown[] } {
  if (p.role === "officer" && !p.can("medical.read") && !p.intelOpen) return { sql: `r.author_id = $${first}`, params: [p.id] };
  const kinds = [...(p.role === "officer" ? [] : ["standard"]), ...(p.can("medical.read") ? ["medical"] : []), ...(p.intelOpen ? ["intelligence"] : [])];
  return {
    sql: `(r.author_id = $${first} or (r.sensitivity = any($${first + 1}) and ($${first + 2} or r.site_id is null or r.site_id = any($${first + 3}::uuid[]))))`,
    params: [p.id, kinds, p.role === "administrator", p.siteIds],
  };
}
const select = `select r.*, s.name as site_name, a.display_name as author_name, h.display_name as assignee_name
  from records r join people a on a.id = r.author_id left join people h on h.id = r.assignee_id left join sites s on s.id = r.site_id`;

export type RecordFilter = { types?: readonly RecordType[]; statuses?: readonly RecordStatus[]; siteId?: string; text?: string; mine?: boolean; /** Serious or critical only. */ serious?: boolean; /** Only those with files attached. */ files?: boolean; /** Incidents of one kind. */ kind?: IncidentKind; limit?: number };
export async function findRecords(db: PoolClient, p: Principal, f: RecordFilter = {}): Promise<RecordRow[]> {
  const v = visible(p, 1);
  const params = [...v.params];
  let where = v.sql;
  const add = (sql: (n: string) => string, value: unknown) => { params.push(value); where += ` and ${sql(`$${params.length}`)}`; };
  if (f.types) add((n) => `r.type = any(${n})`, f.types);
  if (f.statuses) add((n) => `r.status = any(${n})`, f.statuses); else where += " and r.status <> 'archived'";
  if (f.siteId) add((n) => `r.site_id = ${n}`, f.siteId);
  if (f.mine) add((n) => `r.author_id = ${n}`, p.id);
  if (f.kind) add((n) => `r.data->'details'->>'kind' = ${n}`, f.kind);
  if (f.serious) where += " and r.priority <> 'normal'";
  if (f.files) where += " and exists (select 1 from evidence e where e.record_id = r.id and e.status <> 'uploading')";
  if (f.text) add((n) => `(r.title || ' ' || r.reference || ' ' || r.body || ' ' || a.display_name || ' ' || coalesce(s.name, '') || ' ' || coalesce((select string_agg(x #>> '{}', ' ') from jsonb_path_query(r.data->'details', 'strict $.**') x where jsonb_typeof(x) = 'string'), '')) ilike ${n}`, `%${f.text.replace(/[\\%_]/g, "\\$&")}%`);
  return (await db.query<RecordRow>(`${select} where ${where} order by r.updated_at desc limit ${Math.min(f.limit ?? 200, 1000)}`, params)).rows;
}
export const listRecords = (p: Principal, f?: RecordFilter) => inTenant(p, ({ db }) => findRecords(db, p, f));

/** What a card in the feed shows beside the record itself: how many files it has, and the records linked to it that this person may also read. */
export type Beside = { files: Map<string, number>; linked: Map<string, RecordRow[]> };
export const besides = (p: Principal, rows: readonly RecordRow[]): Promise<Beside> => inTenant(p, async ({ db }) => {
  const ids = rows.map((r) => r.id), files = new Map<string, number>(), linked = new Map<string, RecordRow[]>();
  if (!ids.length) return { files, linked };
  for (const x of (await db.query("select record_id, count(*)::int as n from evidence where record_id = any($1) and status <> 'uploading' group by record_id", [ids])).rows) files.set(x.record_id, x.n);
  const pairs = (await db.query("select a, b from record_links where a = any($1) or b = any($1)", [ids])).rows as { a: string; b: string }[], v = visible(p, 2);
  const others = pairs.length ? new Map((await db.query<RecordRow>(`${select} where r.id = any($1) and ${v.sql}`, [[...new Set(pairs.flatMap((x) => [x.a, x.b]))], ...v.params])).rows.map((r) => [r.id, r])) : new Map<string, RecordRow>();
  for (const { a, b } of pairs) for (const [one, other] of [[a, b], [b, a]]) { const r = others.get(other); if (r && ids.includes(one)) linked.set(one, [...(linked.get(one) ?? []), r]); }
  return { files, linked };
});

/** One record this person may read, or a refusal that does not reveal whether it exists. */
export async function loadRecord(db: PoolClient, p: Principal, id: string, lock = false): Promise<RecordRow> {
  const v = visible(p, 2);
  const row = (await db.query<RecordRow>(`${select} where r.id = $1 and ${v.sql}${lock ? " for update of r" : ""}`, [id, ...v.params])).rows[0];
  if (!row) throw notFoundError("That record");
  return row;
}
export const actorOn = (p: Principal, r: Pick<RecordRow, "author_id">) => ({ isAuthor: r.author_id === p.id, canReview: p.can("record.review"), canControl: p.can("live.manage") });

/** A handover is accepted by the next controller (handover.accept), so review steps do not apply until it is locked. */
const movesOn = (p: Principal, r: RecordRow) => (r.type === "handover" && r.status === "pending" ? [] : movesFor(r.status, actorOn(p, r)));

export const recordDetail = (p: Principal, id: string) => inTenant(p, async (ctx) => {
  const { db } = ctx;
  const record = await loadRecord(db, p, id);
  const versions = (await db.query(`select v.version, v.title, v.body, v.status, v.reason, v.created_at, v.data->'details' as details, p.display_name as who from record_versions v left join people p on p.id = v.changed_by where v.record_id = $1 order by v.version desc`, [id])).rows as
    { version: number; title: string; body: string; status: RecordStatus; reason: string; created_at: Date; details: IncidentDetails | null; who: string | null }[];
  const evidence = (await db.query(`select e.id, e.exhibit, e.parent_id, e.filename, e.mime, e.size_bytes, e.sha256, e.status, e.created_at, p.display_name as who from evidence e join people p on p.id = e.uploaded_by where e.record_id = $1 and e.status <> 'uploading' order by e.created_at`, [id])).rows as
    { id: string; exhibit: string; parent_id: string | null; filename: string; mime: string; size_bytes: string; sha256: string; status: string; created_at: Date; who: string }[];
  // Reading someone else's medical or intelligence record is itself recorded.
  if (record.sensitivity !== "standard" && record.author_id !== p.id) await ctx.audit("record.read", { type: "record", id }, { sensitivity: record.sensitivity });
  const response = p.can("live.read") && isAlert(record) ? (await responsesTo(db, [id])).log : [];
  const v = visible(p, 2);
  const linked = (await db.query(`${select} where r.id in (select case when a = $1 then b else a end from record_links where a = $1 or b = $1) and ${v.sql} order by r.occurred_at`, [id, ...v.params])).rows as RecordRow[];
  return { record, linked, response, versions, evidence, moves: movesOn(p, record), mayEdit: mayEdit(p, record) };
});
const mayEdit = (p: Principal, r: RecordRow) => p.can("record.amend") || (r.author_id === p.id && (r.status === "draft" || r.status === "rejected"));

export async function saveVersion(db: PoolClient, org: string, actor: string | null, id: string, reason: string): Promise<void> {
  await db.query(`insert into record_versions (organisation_id, record_id, version, title, body, status, changed_by, reason, data)
    select organisation_id, id, version, title, body, status, $3, $4, nullif(data, '{}'::jsonb) from records where id = $1 and organisation_id = $2`, [id, org, actor, reason]);
}

function checkSite(p: Principal, siteId: string | null) {
  if (siteId && !p.siteIds.includes(siteId)) throw refuse("You are not assigned to that site");
}

/** Also used when something else on the platform raises a record, such as a problem found on patrol. Fields left out take their usual defaults. */
export const createRecord = (ctx: Ctx, input: z.input<typeof createRecordInput>) => makeRecord(ctx, createRecordInput.parse(input));
const create = action(createRecordInput, (ctx, input) => makeRecord(ctx, input));
async function makeRecord({ p, db, audit }: Ctx, input: z.output<typeof createRecordInput>) {
  need(p, "record.create");
  const def = typeDef(input.type);
  if ((input.type === "handover" || input.type === "control_note") && !p.can("live.read")) throw refuse();
  checkSite(p, input.siteId);
  const existing = (await db.query("select reference, author_id from records where id = $1", [input.id])).rows[0];
  if (existing) {
    if (existing.author_id !== p.id) throw new HttpError(409, "That already exists.");
    return { id: input.id, reference: existing.reference, repeated: true };
  }
  const now = new Date();
  const details = input.type === "incident" ? input.details : undefined;
  if (details?.typeId) {
    // The name and kind come from the company's own list. A type taken off the list while a phone had no signal is still accepted as it was sent.
    const t = (await incidentTypes(db)).find((x) => x.id === details.typeId), missed = unanswered(t, details.answers);
    if (missed) throw new HttpError(400, `This question needs an answer: ${missed}`, { issues: [{ path: "details.answers", message: missed }] });
    if (t) { details.kind = t.kind; details.typeName = t.name; } else if (!(await db.query("select 1 from incident_types where id = $1", [details.typeId])).rowCount) { details.typeId = null; details.typeName = ""; }
  } else if (details) details.typeName = "";
  const occurred = details ? incidentTime(input.occurredAt, now) : acceptedTime(input.occurredAt, now);
  if (!occurred) throw new HttpError(400, "Check when it happened. It cannot be in the future, or more than a month ago.", { issues: [{ path: "occurredAt", message: "Check when it happened" }] });
  let body = input.body;
  if (input.type === "assistance_request") {
    const seen = (await db.query("select i.title, s.scanned_at from patrol_scans s join items i on i.id = s.checkpoint_id where s.person_id = $1 and s.scanned_at > now() - interval '12 hours' order by s.scanned_at desc limit 1", [p.id])).rows[0];
    if (seen) body += `\nLast checkpoint: ${seen.title}, ${timeText(seen.scanned_at)}.`;
  }
  let sent: SentForm | null = null;
  if (input.form && input.type === "form_submission") {
    const t = (await db.query("select id, name, questions, needs_photo, site_ids from form_templates where id = $1", [input.form.templateId])).rows[0] as { id: string; name: string; questions: FormQuestion[]; site_ids: string[] } | undefined;
    if (!t) throw new HttpError(400, "That form is no longer in use. Ask your supervisor.");
    if (t.site_ids.length && (!input.siteId || !t.site_ids.includes(input.siteId))) throw new HttpError(400, "That form is not used at this site");
    const missed = unansweredIn(t.questions, input.form.answers), result = check(t.questions, input.form.answers);
    if (missed) throw new HttpError(400, `This question needs an answer: ${missed}`, { issues: [{ path: "form.answers", message: missed }] });
    if (result.invalid) throw new HttpError(400, `Check the answer to: ${result.invalid}`, { issues: [{ path: "form.answers", message: result.invalid }] });
    sent = { templateId: t.id, name: t.name, answers: input.form.answers.filter((a) => t.questions.some((x) => x.q === a.q)), problems: result.problems, checks: result.checks };
    body = [...sent.answers.map((a) => `${a.q}: ${a.a}`), ...(body ? ["", body] : [])].join("\n");
  }
  if (input.type === "statement" && input.declaration?.agree) body += `\n\n${statementDeclaration}\n\nSigned: ${input.declaration.name}, ${whenText(now)}`;
  const data = { ...(input.discreet && input.type === "assistance_request" ? { discreet: true } : {}), ...(input.grading && input.type === "intelligence" ? { grading: input.grading } : {}), ...(details ? { details } : {}), ...(sent ? { form: sent } : {}) };
  const reference = await newReference(db, "records", def.prefix);
  const status: RecordStatus = input.draft && def.initial === "pending" ? "draft" : def.initial;
  const interval = input.type === "lone_worker_check" ? input.checkInMinutes! : null;
  const priority = input.type === "assistance_request" ? "critical" : sent?.problems.length && input.priority === "normal" ? "high" : input.priority;
  await db.query(
    `insert into records (id, organisation_id, site_id, type, reference, title, body, status, sensitivity, priority, author_id, occurred_at, interval_minutes, due_at, data)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [input.id, p.organisationId, input.siteId, input.type, reference, input.title, body, status, def.sensitivity ?? "standard", priority, p.id, occurred, interval, interval ? nextDueAt(occurred, interval) : null, JSON.stringify(data)]);
  await saveVersion(db, p.organisationId, p.id, input.id, "Created");
  await audit("record.created", { type: "record", id: input.id }, { reference, type: input.type, occurredAt: occurred, sentLate: now.getTime() - occurred.getTime() > 60_000 });
  if (input.aboutId && input.aboutId !== input.id) {
    const about = await loadRecord(db, p, input.aboutId).catch(() => null);
    if (about) await db.query("insert into record_links (organisation_id, a, b, created_by) values ($1, least($2::uuid, $3::uuid), greatest($2::uuid, $3::uuid), $4) on conflict do nothing", [p.organisationId, input.id, about.id, p.id]);
  }
  if (details && status === "pending") await incidentArrived(db, p.organisationId, input.id);
  const href = `/office/records/${input.id}`;
  if (input.type === "assistance_request") await notify(db, p.organisationId, await peopleCovering(db, input.siteId, ["controller", "supervisor", "administrator"]), { title: input.discreet ? "An officer needs discreet assistance: do not ring them" : "An officer needs assistance", href: "/control", urgent: true });
  // Out loud in the site's team chat as well, never for a discreet call: the officer's own phone would show it.
  if (input.type === "assistance_request" && !input.discreet) await postEmergency(db, p.organisationId, input.siteId ?? null, `Emergency: ${p.name} has asked for assistance. The control room has been told.`);
  else if (sent?.problems.length) await notify(db, p.organisationId, (await peopleCovering(db, input.siteId, ["supervisor"])).filter((id) => id !== p.id), { title: `${sent.name}: ${sent.problems.length} ${sent.problems.length === 1 ? "problem" : "problems"} found`, body: sent.problems.map((x) => `${x.q}: ${x.a}`).join("; ").slice(0, 300), href, urgent: priority === "critical" });
  else if (input.priority === "critical") await notify(db, p.organisationId, (await peopleCovering(db, input.siteId, ["controller", "supervisor"])).filter((id) => id !== p.id), { title: `Critical ${def.label.toLowerCase()} reported`, href, urgent: true });
  return { id: input.id, reference };
}

/** The lone worker says they are safe: the clock starts again from the time they said it. Repeats and late arrivals never move it backwards. */
const checkIn = action(z.object({ id: z.uuid(), at: z.iso.datetime().optional() }), async ({ p, db, audit }, { id, at }) => {
  const r = await loadRecord(db, p, id, true);
  if (r.type !== "lone_worker_check") throw new HttpError(400, "That is not a lone-worker check");
  if (r.author_id !== p.id && !p.can("live.manage")) throw refuse();
  if (r.status !== "active" && r.status !== "overdue") throw new HttpError(409, "That check has already been closed");
  const now = new Date();
  const said = acceptedTime(at, now);
  const due = nextDueAt(said, r.interval_minutes ?? 60);
  if (r.due_at && due <= r.due_at) return { dueAt: r.due_at };
  const overdue = due <= now;
  await db.query("update records set status = $2, due_at = $3, reminded_at = null, acknowledged_at = case when $2 = 'active' then null else acknowledged_at end, assignee_id = case when $2 = 'active' then null else assignee_id end, escalated_at = case when $2 = 'active' then null else escalated_at end, version = version + 1, updated_at = now() where id = $1", [id, overdue ? "overdue" : "active", due]);
  if (r.author_id !== p.id) await db.query("insert into responses (organisation_id, record_id, person_id, action) values ($1, $2, $3, 'Spoke to them, they are safe')", [p.organisationId, id, p.id]);
  await saveVersion(db, p.organisationId, p.id, id, r.author_id === p.id ? "Checked in" : "Checked in by the control room");
  await audit("lone_worker.checked_in", { type: "record", id }, { at: said, wasOverdue: r.status === "overdue" });
  // Everyone who was told they were late hears that they are safe, so nobody keeps ringing or drives out.
  if (r.status === "overdue" && r.author_id === p.id) await notify(db, p.organisationId, (await peopleCovering(db, r.site_id, ["controller", "supervisor"])).filter((x) => x !== p.id), { title: `${r.author_name} has checked in and is safe`, body: `They missed a check-in and checked in at ${timeText(said)}.`, href: `/records/${id}` });
  return { dueAt: due };
});

const move = action(z.object({ id: z.uuid(), to: z.enum(recordStatuses), note: z.string().trim().max(500).default("") }), async ({ p, db, audit }, { id, to, note }) => {
  const r = await loadRecord(db, p, id, true);
  const allowed = movesOn(p, r).some((m) => m.to === to);
  if (!allowed) throw new HttpError(409, r.author_id === p.id && r.status === "pending" ? "Someone else has to review your own record" : "That record cannot move to that state from here");
  // At a lone-working site, the officer's own check-ins run until they clock out: clocking out closes them.
  if (to === "resolved" && r.type === "lone_worker_check" && r.author_id === p.id && (await db.query("select 1 from shifts h join sites s on s.id = h.site_id where h.person_id = $1 and h.status = 'on' and s.lone_minutes is not null", [p.id])).rowCount) throw new HttpError(409, "This is a lone-working site, so check-ins run until you clock out.");
  if (to === "locked" && r.type === "incident" && (await db.query("select 1 from incident_cases where record_id = $1 and stage <> 'closed'", [id])).rowCount) throw new HttpError(409, "Its follow-up is still open. Close that first.");
  if (to === "rejected" && note.length < 5) throw new HttpError(400, "Say what needs changing", { issues: [{ path: "note", message: "Say what needs changing" }] });
  await db.query("update records set status = $2, version = version + 1, updated_at = now(), resolved_at = case when $2 = 'resolved' then now() else resolved_at end where id = $1", [id, to]);
  if (to === "resolved") {
    if (p.can("live.manage") && r.author_id !== p.id) await logResponse(db, p, id, "Closed", note);
    for (const d of (await db.query("update dispatches set status = 'stood_down', ended_at = now() where record_id = $1 and status in ('sent', 'accepted', 'arrived') returning person_id", [id])).rows) await notify(db, p.organisationId, [d.person_id], { title: "You have been stood down", href: "/field" });
  }
  await saveVersion(db, p.organisationId, p.id, id, note || `${r.status} to ${to}`);
  await audit("record.moved", { type: "record", id }, { from: r.status, to, note });
  if (r.type === "incident" && r.status === "draft" && to === "pending") await incidentArrived(db, p.organisationId, id);
  if (r.author_id !== p.id && (to === "approved" || to === "rejected")) await notify(db, p.organisationId, [r.author_id], { title: to === "approved" ? `${r.reference} was approved` : `${r.reference} was sent back to you`, body: note, href: `/records/${id}` });
});

/** The database keeps the parts of a detail in its own order, so they are compared by content. */
const same = (a: unknown, b: unknown): boolean => (Object(a) !== a || Object(b) !== b ? a === b : Object.keys(a as object).length === Object.keys(b as object).length && Object.entries(a as object).every(([k, v]) => same(v, (b as Record<string, unknown>)[k])));
const amend = action(amendRecordInput, async ({ p, db, audit }, input) => {
  const r = await loadRecord(db, p, input.id, true);
  if (!mayEdit(p, r)) throw refuse("You cannot amend this record");
  if (r.body.includes(statementDeclaration)) throw new HttpError(409, "This statement is signed, so it cannot be changed. Write a further statement and link the two.");
  const details = r.data.details ? input.details : undefined;
  if (r.title === input.title && r.body === input.body && (!details || same(details, whole(r.data.details!)))) throw new HttpError(400, "Nothing has changed");
  await db.query("update records set title = $2, body = $3, data = case when $4::jsonb is null then data else jsonb_set(data, '{details}', $4::jsonb) end, version = version + 1, updated_at = now() where id = $1", [input.id, input.title, input.body, details ? JSON.stringify(details) : null]);
  await saveVersion(db, p.organisationId, p.id, input.id, input.reason);
  await audit("record.amended", { type: "record", id: input.id }, { fromVersion: r.version, reason: input.reason });
});

export const responseChoices = ["Called them, no answer", "Called them, they are safe", "Called the site", "Sent someone", "Called 999", "Told the duty manager", "Other"] as const;
const isAlert = (r: RecordRow) => r.type === "lone_worker_check" || r.type === "assistance_request" || r.type === "incident";
async function logResponse(db: PoolClient, p: Principal, id: string, what: string, note = "") {
  await db.query("insert into responses (organisation_id, record_id, person_id, action, note) values ($1, $2, $3, $4, $5)", [p.organisationId, id, p.id, what, note]);
  await db.query("update records set acknowledged_at = coalesce(acknowledged_at, now()), assignee_id = coalesce(assignee_id, $2) where id = $1", [id, p.id]);
}
/** A controller takes ownership of something live, so two people do not both assume the other has it. */
const take = action(z.object({ id: z.uuid() }), async ({ p, db, audit }, { id }) => {
  need(p, "live.manage");
  if (!isAlert(await loadRecord(db, p, id, true))) throw new HttpError(400, "That is not a live alert");
  await db.query("update records set assignee_id = $2, updated_at = now() where id = $1", [id, p.id]);
  await logResponse(db, p, id, "Took ownership");
  await audit("record.taken", { type: "record", id });
});
/** Each attempt to deal with an alert, kept in order with the time. */
const respond = action(z.object({ id: z.uuid(), what: z.enum(responseChoices), note: z.string().trim().max(500).default("") }), async ({ p, db }, i) => {
  need(p, "live.manage");
  if (!isAlert(await loadRecord(db, p, i.id, true))) throw new HttpError(400, "That is not a live alert");
  if (i.what === "Other" && i.note.length < 3) throw new HttpError(400, "Say what you did", { issues: [{ path: "note", message: "Say what you did" }] });
  await logResponse(db, p, i.id, i.what, i.note);
});
/** Sends a named officer who is on shift. They see only what the controller writes here, never the record itself. */
const dispatch = action(z.object({ id: z.uuid(), personId: z.uuid(), instructions: z.string().trim().min(5, "Tell them where to go and what to do").max(1000) }), async ({ p, db, audit }, i) => {
  need(p, "live.manage");
  const r = await loadRecord(db, p, i.id, true);
  if (!isAlert(r) || ["locked", "archived", "resolved"].includes(r.status)) throw new HttpError(409, "That is no longer live");
  if (r.author_id === i.personId && r.type !== "incident") throw new HttpError(400, "Send someone other than the officer who needs help");
  const officer = (await db.query("select p.display_name as name from people p join shifts s on s.person_id = p.id where p.id = $1 and p.active and s.status = 'on' and s.site_id = any($2::uuid[])", [i.personId, p.siteIds])).rows[0];
  if (!officer) throw new HttpError(409, "They are not on shift");
  const { rows } = await db.query("insert into dispatches (organisation_id, record_id, person_id, sent_by, instructions) values ($1, $2, $3, $4, $5) returning id", [p.organisationId, i.id, i.personId, p.id, i.instructions]);
  await logResponse(db, p, i.id, `Sent ${officer.name}`, i.instructions);
  await audit("dispatch.sent", { type: "record", id: i.id }, { dispatch: rows[0].id, to: i.personId });
  await notify(db, p.organisationId, [i.personId], { title: "The control room is sending you somewhere", href: "/field", urgent: true });
});
const dispatchSteps: Record<string, string[]> = { sent: ["accepted", "declined"], accepted: ["arrived", "declined"], arrived: ["done"] };
const dispatchMove = action(z.object({ id: z.uuid(), to: z.enum(["accepted", "arrived", "done", "declined", "stood_down"]), at: z.iso.datetime().optional() }), async ({ p, db, audit }, i) => {
  const d = (await db.query("select * from dispatches where id = $1 for update", [i.id])).rows[0];
  const own = d?.person_id === p.id;
  if (!d || (!own && !p.can("live.manage"))) throw notFoundError("That job");
  if (d.status === i.to) return;
  if (i.to === "stood_down" ? !p.can("live.manage") || !dispatchSteps[d.status] : !own || !dispatchSteps[d.status]?.includes(i.to)) throw new HttpError(409, "That job has moved on. Open your home page again.");
  const when = acceptedTime(i.at, new Date()), column = i.to === "accepted" ? "accepted_at" : i.to === "arrived" ? "arrived_at" : "ended_at";
  await db.query(`update dispatches set status = $2, ${column} = $3 where id = $1`, [i.id, i.to, when]);
  const words = { accepted: "On my way", arrived: "Arrived", done: "Finished there", declined: "Cannot go", stood_down: "Stood down" }[i.to];
  await db.query("insert into responses (organisation_id, record_id, person_id, action) values ($1, $2, $3, $4)", [p.organisationId, d.record_id, p.id, words]);
  await audit(`dispatch.${i.to}`, { type: "record", id: d.record_id }, { dispatch: i.id });
  if (i.to === "declined") await notify(db, p.organisationId, [d.sent_by], { title: "An officer you sent cannot go", href: "/control", urgent: true });
  if (i.to === "stood_down") await notify(db, p.organisationId, [d.person_id], { title: "You have been stood down", href: "/field" });
});
export type Dispatch = { id: string; record_id: string; person_id: string; name: string; status: string; instructions: string; sent_at: Date; site_name: string | null };
const liveDispatch = "select d.id, d.record_id, d.person_id, p.display_name as name, d.status, d.instructions, d.sent_at, s.name as site_name from dispatches d join people p on p.id = d.person_id join records r on r.id = d.record_id left join sites s on s.id = r.site_id where d.status in ('sent', 'accepted', 'arrived')";
export const myJobs = async (db: PoolClient, p: Principal) => (await db.query<Dispatch>(`${liveDispatch} and d.person_id = $1 order by d.sent_at`, [p.id])).rows;
export type Response = { record_id: string; action: string; note: string; created_at: Date; who: string };
/** What has been done about each of these alerts, and who is on the way. */
export async function responsesTo(db: PoolClient, ids: string[]): Promise<{ log: Response[]; jobs: Dispatch[] }> {
  return { log: (await db.query<Response>("select r.record_id, r.action, r.note, r.created_at, p.display_name as who from responses r join people p on p.id = r.person_id where r.record_id = any($1::uuid[]) order by r.id", [ids])).rows, jobs: (await db.query<Dispatch>(`${liveDispatch} and d.record_id = any($1::uuid[])`, [ids])).rows };
}

/** The next controller confirms they have read the handover. That is acknowledgement, not review, so it is its own step. */
const acceptHandover = action(z.object({ id: z.uuid() }), async ({ p, db, audit }, { id }) => {
  need(p, "live.manage");
  const r = await loadRecord(db, p, id, true);
  if (r.type !== "handover" || r.status !== "pending") throw new HttpError(409, "That handover has already been accepted");
  if (r.author_id === p.id) throw refuse("The next controller has to accept your handover");
  await db.query("update records set status = 'locked', assignee_id = $2, version = version + 1, updated_at = now() where id = $1", [id, p.id]);
  await saveVersion(db, p.organisationId, p.id, id, "Handover accepted");
  await audit("handover.accepted", { type: "record", id });
});
/** Ties two records together. Each person still sees only the ones they are allowed to. */
const link = action(z.object({ id: z.uuid(), reference: z.string().trim().toUpperCase().min(5, "Enter the other record's reference") }), async ({ p, db, audit }, i) => {
  if (p.role === "officer") throw refuse();
  await loadRecord(db, p, i.id);
  const other = (await db.query("select id from records where reference = $1", [i.reference])).rows[0];
  if (!other) throw notFoundError("That reference");
  await loadRecord(db, p, other.id);
  if (other.id === i.id) throw new HttpError(400, "That is this record");
  await db.query("insert into record_links (organisation_id, a, b, created_by) values ($1, least($2::uuid, $3::uuid), greatest($2::uuid, $3::uuid), $4) on conflict do nothing", [p.organisationId, i.id, other.id, p.id]);
  await audit("record.linked", { type: "record", id: i.id }, { to: i.reference });
});
/** Opens intelligence for 30 minutes. The reason is kept, along with every search and every entry opened. */
const openIntel = action(z.object({ reason: z.string().trim().min(10, "Say why you need it, in a sentence").max(500) }), async ({ p, db, audit }, { reason }) => {
  need(p, "intel.use", "intelligence");
  await db.query("insert into intel_access (organisation_id, person_id, reason, expires_at) values ($1, $2, $3, now() + interval '30 minutes')", [p.organisationId, p.id, reason]);
  await audit("intel.opened", undefined, { reason });
});
export const recordActions = { "record.link": link, "intel.open": openIntel, "handover.accept": acceptHandover, "record.create": create, "record.checkIn": checkIn, "record.move": move, "record.amend": amend, "record.take": take, "record.respond": respond, "dispatch.send": dispatch, "dispatch.move": dispatchMove };
export const isRecordType = (t: string | undefined): t is RecordType => !!t && (recordTypes as readonly string[]).includes(t);

/**
 * Marks late lone-worker checks and tells people, for one organisation. After the company's chosen delay, if it is still open, everyone responsible
 * for the site is told again, administrators included.
 */
export async function sweepLoneWorkers(db: PoolClient, org: string): Promise<{ reminded: number; overdue: number; escalated: number }> {
  const set = (await db.query("select settings from organisations where id = $1", [org])).rows[0]?.settings ?? {};
  const soon = (await db.query("update records set reminded_at = now() where type = 'lone_worker_check' and status = 'active' and reminded_at is null and due_at between now() and now() + interval '5 minutes' returning author_id")).rows;
  if (soon.length) await notify(db, org, soon.map((r) => r.author_id), { title: "Your lone-worker check-in is due", href: "/field" });
  const late = (await db.query("update records set status = 'overdue', version = version + 1, updated_at = now() where type = 'lone_worker_check' and status = 'active' and due_at < now() returning id, site_id")).rows;
  for (const r of late) {
    await saveVersion(db, org, null, r.id, "Check-in missed");
    await writeAudit(db, org, null, "lone_worker.overdue", { type: "record", id: r.id });
    await notify(db, org, await peopleCovering(db, r.site_id, ["controller", "supervisor"]), { title: "A lone-worker check-in is overdue", href: "/control", urgent: true });
  }
  const waiting = (await db.query("update records set escalated_at = now(), updated_at = now() where status = 'overdue' and escalated_at is null and due_at < now() - make_interval(mins => $1) returning id, site_id", [Number(set.escalateMinutes ?? 10)])).rows;
  for (const r of waiting) {
    await writeAudit(db, org, null, "lone_worker.escalated", { type: "record", id: r.id });
    await notify(db, org, await peopleCovering(db, r.site_id, ["controller", "supervisor", "administrator"]), { title: "Escalation: a lone worker has still not checked in", href: "/control", urgent: true });
  }
  // A call for help nobody has picked up goes to everyone responsible, administrators included.
  const unanswered = (await db.query("update records set escalated_at = now(), updated_at = now() where type = 'assistance_request' and status = 'active' and acknowledged_at is null and escalated_at is null and created_at < now() - make_interval(mins => $1) returning id, site_id", [Number(set.assistMinutes ?? 2)])).rows;
  for (const r of unanswered) {
    await writeAudit(db, org, null, "assistance.escalated", { type: "record", id: r.id });
    await notify(db, org, await peopleCovering(db, r.site_id, ["controller", "supervisor", "administrator"]), { title: "Escalation: a call for help has not been answered", href: "/control", urgent: true });
  }
  return { reminded: soon.length, overdue: late.length, escalated: waiting.length + unanswered.length };
}
export type { Ctx };
