import "server-only";
import type { PoolClient } from "pg";
import { z } from "zod";
import { movesFor, recordStatuses, type RecordStatus } from "@/domain/lifecycle";
import { nextDueAt } from "@/domain/lone-worker";
import { acceptedTime, amendRecordInput, createRecordInput, recordTypes, typeDef, type RecordType } from "@/domain/record-input";
import { action, inTenant, newReference, writeAudit, type Ctx } from "./action";
import { HttpError, notFoundError, refuse } from "./errors";
import { notify, peopleCovering } from "./notify";
import { need, type Principal } from "./principal";

export type RecordRow = {
  id: string; reference: string; type: RecordType; title: string; body: string; status: RecordStatus; sensitivity: string; priority: "normal" | "high" | "critical";
  site_id: string | null; site_name: string | null; author_id: string; author_name: string; assignee_name: string | null;
  occurred_at: Date; due_at: Date | null; interval_minutes: number | null; version: number; updated_at: Date;
};

/**
 * What a person may read, as SQL over alias r. Your own records, always. Otherwise a role above officer, on a site you cover (or with no site),
 * and for medical or intelligence records the personal clearance as well.
 */
export function visible(p: Principal, first: number): { sql: string; params: unknown[] } {
  if (p.role === "officer" && !p.can("medical.read") && !p.can("intel.use")) return { sql: `r.author_id = $${first}`, params: [p.id] };
  const kinds = [...(p.role === "officer" ? [] : ["standard"]), ...(p.can("medical.read") ? ["medical"] : []), ...(p.can("intel.use") ? ["intelligence"] : [])];
  return {
    sql: `(r.author_id = $${first} or (r.sensitivity = any($${first + 1}) and ($${first + 2} or r.site_id is null or r.site_id = any($${first + 3}::uuid[]))))`,
    params: [p.id, kinds, p.role === "administrator", p.siteIds],
  };
}
const select = `select r.*, s.name as site_name, a.display_name as author_name, h.display_name as assignee_name
  from records r join people a on a.id = r.author_id left join people h on h.id = r.assignee_id left join sites s on s.id = r.site_id`;

export type RecordFilter = { types?: readonly RecordType[]; statuses?: readonly RecordStatus[]; siteId?: string; text?: string; mine?: boolean; limit?: number };
export async function findRecords(db: PoolClient, p: Principal, f: RecordFilter = {}): Promise<RecordRow[]> {
  const v = visible(p, 1);
  const params = [...v.params];
  let where = v.sql;
  const add = (sql: (n: string) => string, value: unknown) => { params.push(value); where += ` and ${sql(`$${params.length}`)}`; };
  if (f.types) add((n) => `r.type = any(${n})`, f.types);
  if (f.statuses) add((n) => `r.status = any(${n})`, f.statuses); else where += " and r.status <> 'archived'";
  if (f.siteId) add((n) => `r.site_id = ${n}`, f.siteId);
  if (f.mine) add((n) => `r.author_id = ${n}`, p.id);
  if (f.text) add((n) => `(r.title || ' ' || r.reference || ' ' || r.body) ilike ${n}`, `%${f.text.replace(/[\\%_]/g, "\\$&")}%`);
  return (await db.query<RecordRow>(`${select} where ${where} order by r.updated_at desc limit ${Math.min(f.limit ?? 200, 1000)}`, params)).rows;
}
export const listRecords = (p: Principal, f?: RecordFilter) => inTenant(p, ({ db }) => findRecords(db, p, f));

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
  const versions = (await db.query(`select v.version, v.title, v.body, v.status, v.reason, v.created_at, p.display_name as who from record_versions v left join people p on p.id = v.changed_by where v.record_id = $1 order by v.version desc`, [id])).rows as
    { version: number; title: string; body: string; status: RecordStatus; reason: string; created_at: Date; who: string | null }[];
  const evidence = (await db.query(`select e.id, e.filename, e.mime, e.size_bytes, e.sha256, e.status, e.created_at, p.display_name as who from evidence e join people p on p.id = e.uploaded_by where e.record_id = $1 and e.status <> 'uploading' order by e.created_at`, [id])).rows as
    { id: string; filename: string; mime: string; size_bytes: string; sha256: string; status: string; created_at: Date; who: string }[];
  // Reading someone else's medical or intelligence record is itself recorded.
  if (record.sensitivity !== "standard" && record.author_id !== p.id) await ctx.audit("record.read", { type: "record", id }, { sensitivity: record.sensitivity });
  return { record, versions, evidence, moves: movesOn(p, record), mayEdit: mayEdit(p, record) };
});
const mayEdit = (p: Principal, r: RecordRow) => p.can("record.amend") || (r.author_id === p.id && (r.status === "draft" || r.status === "rejected"));

export async function saveVersion(db: PoolClient, org: string, actor: string | null, id: string, reason: string): Promise<void> {
  await db.query(`insert into record_versions (organisation_id, record_id, version, title, body, status, changed_by, reason)
    select organisation_id, id, version, title, body, status, $3, $4 from records where id = $1 and organisation_id = $2`, [id, org, actor, reason]);
}

function checkSite(p: Principal, siteId: string | null) {
  if (siteId && !p.siteIds.includes(siteId)) throw refuse("You are not assigned to that site");
}

const create = action(createRecordInput, async ({ p, db, audit }, input) => {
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
  const occurred = acceptedTime(input.occurredAt, now);
  const reference = await newReference(db, "records", def.prefix);
  const status: RecordStatus = input.draft && def.initial === "pending" ? "draft" : def.initial;
  const interval = input.type === "lone_worker_check" ? input.checkInMinutes! : null;
  const priority = input.type === "assistance_request" ? "critical" : input.priority;
  await db.query(
    `insert into records (id, organisation_id, site_id, type, reference, title, body, status, sensitivity, priority, author_id, occurred_at, interval_minutes, due_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [input.id, p.organisationId, input.siteId, input.type, reference, input.title, input.body, status, def.sensitivity ?? "standard", priority, p.id, occurred, interval, interval ? nextDueAt(occurred, interval) : null]);
  await saveVersion(db, p.organisationId, p.id, input.id, "Created");
  await audit("record.created", { type: "record", id: input.id }, { reference, type: input.type, occurredAt: occurred, sentLate: now.getTime() - occurred.getTime() > 60_000 });
  const href = `/office/records/${input.id}`;
  if (input.type === "assistance_request") await notify(db, p.organisationId, await peopleCovering(db, input.siteId, ["controller", "supervisor", "administrator"]), { title: "An officer needs assistance", href: "/control", urgent: true });
  else if (input.priority === "critical") await notify(db, p.organisationId, (await peopleCovering(db, input.siteId, ["controller", "supervisor"])).filter((id) => id !== p.id), { title: `Critical ${def.label.toLowerCase()} reported`, href, urgent: true });
  return { id: input.id, reference };
});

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
  await db.query("update records set status = $2, due_at = $3, escalated_at = case when $2 = 'active' then null else escalated_at end, version = version + 1, updated_at = now() where id = $1", [id, overdue ? "overdue" : "active", due]);
  await saveVersion(db, p.organisationId, p.id, id, r.author_id === p.id ? "Checked in" : "Checked in by the control room");
  await audit("lone_worker.checked_in", { type: "record", id }, { at: said, wasOverdue: r.status === "overdue" });
  return { dueAt: due };
});

const move = action(z.object({ id: z.uuid(), to: z.enum(recordStatuses), note: z.string().trim().max(500).default("") }), async ({ p, db, audit }, { id, to, note }) => {
  const r = await loadRecord(db, p, id, true);
  const allowed = movesOn(p, r).some((m) => m.to === to);
  if (!allowed) throw new HttpError(409, r.author_id === p.id && r.status === "pending" ? "Someone else has to review your own record" : "That record cannot move to that state from here");
  if (to === "rejected" && note.length < 5) throw new HttpError(400, "Say what needs changing", { issues: [{ path: "note", message: "Say what needs changing" }] });
  await db.query("update records set status = $2, version = version + 1, updated_at = now() where id = $1", [id, to]);
  await saveVersion(db, p.organisationId, p.id, id, note || `${r.status} to ${to}`);
  await audit("record.moved", { type: "record", id }, { from: r.status, to, note });
  if (r.author_id !== p.id && (to === "approved" || to === "rejected")) await notify(db, p.organisationId, [r.author_id], { title: to === "approved" ? `${r.reference} was approved` : `${r.reference} was sent back to you`, body: note, href: `/records/${id}` });
});

const amend = action(amendRecordInput, async ({ p, db, audit }, input) => {
  const r = await loadRecord(db, p, input.id, true);
  if (!mayEdit(p, r)) throw refuse("You cannot amend this record");
  if (r.title === input.title && r.body === input.body) throw new HttpError(400, "Nothing has changed");
  await db.query("update records set title = $2, body = $3, version = version + 1, updated_at = now() where id = $1", [input.id, input.title, input.body]);
  await saveVersion(db, p.organisationId, p.id, input.id, input.reason);
  await audit("record.amended", { type: "record", id: input.id }, { fromVersion: r.version, reason: input.reason });
});

/** A controller takes ownership of something live, so two people do not both assume the other has it. */
const take = action(z.object({ id: z.uuid() }), async ({ p, db, audit }, { id }) => {
  need(p, "live.manage");
  await loadRecord(db, p, id, true);
  await db.query("update records set assignee_id = $2, updated_at = now() where id = $1", [id, p.id]);
  await audit("record.taken", { type: "record", id });
});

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
export const recordActions = { "handover.accept": acceptHandover, "record.create": create, "record.checkIn": checkIn, "record.move": move, "record.amend": amend, "record.take": take };
export const isRecordType = (t: string | undefined): t is RecordType => !!t && (recordTypes as readonly string[]).includes(t);

/**
 * Marks late lone-worker checks and tells people, for one organisation. Ten minutes later, if nobody has dealt with it, everyone responsible
 * for the site is told again, administrators included.
 */
export async function sweepLoneWorkers(db: PoolClient, org: string): Promise<{ overdue: number; escalated: number }> {
  const late = (await db.query("update records set status = 'overdue', version = version + 1, updated_at = now() where type = 'lone_worker_check' and status = 'active' and due_at < now() returning id, site_id")).rows;
  for (const r of late) {
    await saveVersion(db, org, null, r.id, "Check-in missed");
    await writeAudit(db, org, null, "lone_worker.overdue", { type: "record", id: r.id });
    await notify(db, org, await peopleCovering(db, r.site_id, ["controller", "supervisor"]), { title: "A lone-worker check-in is overdue", href: "/control", urgent: true });
  }
  const waiting = (await db.query("update records set escalated_at = now(), updated_at = now() where status = 'overdue' and escalated_at is null and due_at < now() - interval '10 minutes' returning id, site_id")).rows;
  for (const r of waiting) {
    await writeAudit(db, org, null, "lone_worker.escalated", { type: "record", id: r.id });
    await notify(db, org, await peopleCovering(db, r.site_id, ["controller", "supervisor", "administrator"]), { title: "Escalation: a lone worker has not checked in for over 10 minutes", href: "/control", urgent: true });
  }
  return { overdue: late.length, escalated: waiting.length };
}
export type { Ctx };
