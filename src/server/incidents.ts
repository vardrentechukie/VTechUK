import "server-only";
import type { PoolClient } from "pg";
import { z } from "zod";
import { roles } from "@/domain/access";
import { flags, incidentKinds, kindIds, kindName, question, whole, type IncidentDetails, type IncidentKind, type IncidentType } from "@/domain/incident";
import { riddorCategories, riddorDeadline } from "@/domain/security-laws";
import { caseStages, connection, hseCheck, hseChoices, levels, matches, policeHow, policeStates, starterTypes, type CaseStage, type Level, type Rule } from "@/domain/incident-rules";
import type { Letter } from "@/domain/letter";
import { addDays, dateText, fromLondon, localParts } from "@/domain/time";
import { action, inTenant, writeAudit, type Ctx } from "./action";
import { HttpError, notFoundError, refuse } from "./errors";
import { notify, peopleCovering } from "./notify";
import { need, type Principal } from "./principal";
import { loadRecord, visible, type RecordRow } from "./records";

const today = () => localParts(new Date()).date;
const day = z.iso.date("Enter a date").nullish().or(z.literal("").transform(() => null)), one = z.uuid().nullish().or(z.literal("").transform(() => null));
const keys = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const log = (db: PoolClient, org: string, record: string, person: string | null, what: string, note = "") => db.query("insert into incident_log (organisation_id, record_id, person_id, what, note) values ($1, $2, $3, $4, $5)", [org, record, person, what, note]);

// ------------------------------------------------------------------------------------------------------------------ Types and rules
/** The company's own types, for the report form. Everyone who can report needs them. */
export const incidentTypes = async (db: PoolClient): Promise<IncidentType[]> => (await db.query("select id, kind, name, guidance, priority, questions, needs_photo from incident_types where active order by name")).rows;
export const listTypes = (p: Principal) => inTenant(p, ({ db }) => incidentTypes(db));
export type RuleRow = Rule & { id: string; name: string; after_minutes: number; tell_roles: string[]; tell_people: string[]; urgent: boolean; follow_up: boolean; actions: { title: string; days: number }[]; version: number; updated_at: Date };
const activeRules = async (db: PoolClient, late: boolean) => (await db.query<RuleRow>(`select * from incident_rules where active and after_minutes ${late ? ">" : "="} 0 order by created_at`)).rows;
export const incidentSettings = (p: Principal) => inTenant(p, async ({ db }) => {
  need(p, "admin.manage");
  return { types: (await db.query<IncidentType & { version: number; used: number }>("select t.*, (select count(*)::int from records r where r.type = 'incident' and r.data->'details'->>'typeId' = t.id::text) as used from incident_types t where t.active order by t.name")).rows, rules: (await db.query<RuleRow>("select * from incident_rules where active order by after_minutes, created_at")).rows,
    people: (await db.query("select id, display_name as name from people where active and role <> 'officer' order by 2")).rows as { id: string; name: string }[] };
});

const saveType = action(z.object({ id: one, version: z.coerce.number().int().default(0), kind: z.enum(kindIds), name: z.string().trim().min(2, "Give it a name").max(80), guidance: z.string().trim().max(1000).default(""), priority: z.enum(levels).default("normal"), needsPhoto: z.boolean().default(false), questions: z.array(question).max(20, "Ask up to 20 questions").default([]) }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage");
  if (new Set(i.questions.map((x) => x.q.toLowerCase())).size !== i.questions.length) throw new HttpError(400, "Two of the questions are the same", { issues: [{ path: "questions", message: "Two of the questions are the same" }] });
  if ((await db.query("select 1 from incident_types where active and lower(name) = lower($1) and id is distinct from $2", [i.name, i.id ?? null])).rowCount) throw new HttpError(409, "There is already a type with that name", { issues: [{ path: "name", message: "There is already a type with that name" }] });
  const values = [i.kind, i.name, i.guidance, i.priority, i.needsPhoto, JSON.stringify(i.questions)];
  if (!i.id) { const id = (await db.query("insert into incident_types (organisation_id, kind, name, guidance, priority, needs_photo, questions) values ($1, $2, $3, $4, $5, $6, $7) returning id", [p.organisationId, ...values])).rows[0].id; await audit("incident_type.added", { type: "incident_type", id }, { name: i.name }); return { id }; }
  const done = await db.query("update incident_types set kind = $3, name = $4, guidance = $5, priority = $6, needs_photo = $7, questions = $8, version = version + 1, updated_at = now() where id = $1 and version = $2 and active", [i.id, i.version, ...values]);
  if (!done.rowCount) throw new HttpError(409, "Someone else has changed this. Reload the page to see the latest.", { code: "stale" });
  await audit("incident_type.changed", { type: "incident_type", id: i.id }, { name: i.name });
  return { id: i.id };
});
const removeType = action(z.object({ id: z.uuid() }), async ({ p, db, audit }, { id }) => { need(p, "admin.manage"); if (!(await db.query("update incident_types set active = false, version = version + 1, updated_at = now() where id = $1 and active", [id])).rowCount) throw notFoundError("That type"); await audit("incident_type.removed", { type: "incident_type", id }); });
const addStarters = action(z.object({ names: z.array(z.string()).min(1, "Choose at least one").max(40) }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage");
  let n = 0;
  for (const s of starterTypes.filter((x) => i.names.includes(x.name))) n += (await db.query("insert into incident_types (organisation_id, kind, name, guidance, priority, needs_photo, questions) values ($1, $2, $3, $4, $5, $6, $7) on conflict (organisation_id, lower(name)) where active do nothing", [p.organisationId, s.kind, s.name, s.guidance ?? "", s.priority ?? "normal", s.photo ?? false, JSON.stringify((s.questions ?? []).map(([q, t, required]) => ({ q, type: Array.isArray(t) ? "choice" : t, options: Array.isArray(t) ? t : [], required: required ?? false })))])).rowCount ?? 0;
  if (n) await audit("incident_type.added", undefined, { names: i.names });
  return { added: n };
});
const ruleInput = z.object({
  id: one, version: z.coerce.number().int().default(0), name: z.string().trim().min(3, "Give the rule a name").max(120), kinds: z.array(z.enum(kindIds)).default([]), typeIds: z.array(z.uuid()).default([]), siteIds: z.array(z.uuid()).default([]), flags: z.array(z.enum(keys(flags))).default([]), minPriority: z.enum(levels).default("normal"),
  afterMinutes: z.coerce.number().int().min(0).max(10080).default(0), tellRoles: z.array(z.enum(roles)).default([]), tellPeople: z.array(z.uuid()).default([]), urgent: z.boolean().default(false), followUp: z.boolean().default(false),
  actions: z.array(z.object({ title: z.string().trim().min(3, "Say what has to be done").max(160), days: z.coerce.number().int().min(0).max(365) })).max(10).default([]),
}).superRefine((v, ctx) => { if (!v.tellRoles.length && !v.tellPeople.length && !v.followUp && !v.actions.length) ctx.addIssue({ code: "custom", path: ["tellRoles"], message: "Say who to tell, or what to set up" }); });
const saveRule = action(ruleInput, async ({ p, db, audit }, i) => {
  need(p, "admin.manage");
  const known = async (table: string, ids: string[]) => { if (ids.length && (await db.query(`select count(*)::int as n from ${table} where id = any($1::uuid[]) and active`, [ids])).rows[0].n !== new Set(ids).size) throw new HttpError(400, "Something on this rule is no longer there. Reload the page and choose again."); };
  await known("incident_types", i.typeIds); await known("sites", i.siteIds); await known("people", i.tellPeople);
  const values = [i.name, i.kinds, i.typeIds, i.siteIds, i.flags, i.minPriority, i.afterMinutes, i.tellRoles, i.tellPeople, i.urgent, i.followUp || i.actions.length > 0, JSON.stringify(i.actions)];
  if (!i.id) { const id = (await db.query("insert into incident_rules (organisation_id, name, kinds, type_ids, site_ids, flags, min_priority, after_minutes, tell_roles, tell_people, urgent, follow_up, actions) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) returning id", [p.organisationId, ...values])).rows[0].id; await audit("incident_rule.added", { type: "incident_rule", id }, { name: i.name }); return { id }; }
  const done = await db.query("update incident_rules set name = $3, kinds = $4, type_ids = $5, site_ids = $6, flags = $7, min_priority = $8, after_minutes = $9, tell_roles = $10, tell_people = $11, urgent = $12, follow_up = $13, actions = $14, version = version + 1, updated_at = now() where id = $1 and version = $2 and active", [i.id, i.version, ...values]);
  if (!done.rowCount) throw new HttpError(409, "Someone else has changed this. Reload the page to see the latest.", { code: "stale" });
  await audit("incident_rule.changed", { type: "incident_rule", id: i.id }, { name: i.name });
  return { id: i.id };
});
const removeRule = action(z.object({ id: z.uuid() }), async ({ p, db, audit }, { id }) => { need(p, "admin.manage"); if (!(await db.query("update incident_rules set active = false, version = version + 1, updated_at = now() where id = $1 and active", [id])).rowCount) throw notFoundError("That rule"); await audit("incident_rule.removed", { type: "incident_rule", id }); });
/** The three rules nearly every guarding company wants. */
const usualRules = action(z.object({}), async ({ p, db, audit }) => {
  need(p, "admin.manage");
  if ((await db.query("select 1 from incident_rules where active")).rowCount) throw new HttpError(409, "You already have rules");
  const add = (name: string, x: { flags?: string[]; min?: Level; after?: number; tell: string[]; urgent?: boolean; follow?: boolean; actions?: { title: string; days: number }[] }) => db.query("insert into incident_rules (organisation_id, name, flags, min_priority, after_minutes, tell_roles, urgent, follow_up, actions) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)", [p.organisationId, name, x.flags ?? [], x.min ?? "normal", x.after ?? 0, x.tell, x.urgent ?? false, x.follow ?? false, JSON.stringify(x.actions ?? [])]);
  await add("Serious and critical incidents", { min: "high", tell: ["supervisor"], follow: true });
  await add("Someone hurt, or a weapon", { flags: ["injured", "weapon"], tell: ["supervisor", "administrator"], urgent: true, follow: true, actions: [{ title: "Check on everyone involved and offer support", days: 1 }] });
  await add("Not reviewed after a day", { after: 1440, tell: ["administrator"] });
  await audit("incident_rule.added", undefined, { names: "the usual three" });
});

type Raised = Pick<RecordRow, "id" | "reference" | "site_id" | "priority" | "author_id" | "data">;
/** Runs one rule once for one incident, and writes down who was told. */
async function runRule(db: PoolClient, org: string, r: RuleRow, x: Raised, siteName: string): Promise<boolean> {
  if (!(await db.query("insert into incident_rule_runs (organisation_id, rule_id, record_id) values ($1, $2, $3) on conflict do nothing", [org, r.id, x.id])).rowCount) return false;
  // Being named on a rule never lets anyone see a site they do not cover, and officers only ever see their own reports.
  const named = (await db.query("select id from people where id = any($1::uuid[]) and active and role <> 'officer' and (role = 'administrator' or $2::uuid is null or $2 = any(site_ids))", [r.tell_people, x.site_id])).rows.map((y) => y.id as string);
  const told = [...new Set([...(await peopleCovering(db, x.site_id, r.tell_roles.filter((y) => y !== "officer"))), ...named])].filter((id) => id !== x.author_id), what = kindName(whole(x.data.details!));
  await notify(db, org, told, { title: r.after_minutes ? `Still to be reviewed: ${what}` : `Incident reported: ${what}`, body: [x.reference, siteName].filter(Boolean).join(", "), href: `/office/records/${x.id}`, urgent: r.urgent });
  const names = told.length ? (await db.query("select string_agg(display_name, ', ' order by display_name) as n from people where id = any($1::uuid[])", [told])).rows[0].n : "";
  await log(db, org, x.id, null, `Rule: ${r.name}`, told.length ? `Told ${names}` : "There was nobody else to tell");
  if (r.follow_up) { await openCase(db, org, x.id, null); for (const a of r.actions) await db.query("insert into incident_actions (organisation_id, record_id, title, due_on) values ($1, $2, $3, $4)", [org, x.id, a.title, addDays(today(), a.days)]); }
  return true;
}
/** Called the moment an incident arrives. */
export async function incidentArrived(db: PoolClient, org: string, id: string): Promise<void> {
  const x = (await db.query("select r.*, s.name as site_name from records r left join sites s on s.id = r.site_id where r.id = $1", [id])).rows[0] as RecordRow;
  if (!x?.data.details) return;
  for (const r of await activeRules(db, false)) if (matches(r, { priority: x.priority, site_id: x.site_id, details: x.data.details })) await runRule(db, org, r, x, x.site_name ?? "");
}
/** Every minute: reports nobody has reviewed in the time a rule allows. Only reports sent after the rule was last changed, so a new rule never sets off weeks of old alerts. */
export async function sweepIncidentRules(db: PoolClient, org: string): Promise<number> {
  let n = 0;
  for (const r of await activeRules(db, true)) for (const x of (await db.query("select r.*, s.name as site_name from records r left join sites s on s.id = r.site_id where r.type = 'incident' and r.status = 'pending' and r.data ? 'details' and r.created_at < now() - make_interval(mins => $1) and r.created_at > $2 and not exists (select 1 from incident_rule_runs y where y.rule_id = $3 and y.record_id = r.id) order by r.created_at limit 100", [r.after_minutes, r.updated_at, r.id])).rows as RecordRow[])
    if (matches(r, { priority: x.priority, site_id: x.site_id, details: x.data.details! }) && (await runRule(db, org, r, x, x.site_name ?? ""))) n += 1;
  return n;
}
/** Each morning: anyone with something due or late hears once that day. */
export async function remindIncidentActions(db: PoolClient, org: string): Promise<number> {
  const rows = (await db.query("update incident_actions a set reminded_on = $1 from incident_cases k where k.record_id = a.record_id and a.status = 'open' and a.due_on <= $1 and a.reminded_on is distinct from $1 returning a.person_id, k.owner_id", [today()])).rows, officers = new Set((await db.query("select id from people where role = 'officer'")).rows.map((x) => x.id as string)), who = [...new Set(rows.map((x) => (x.person_id ?? x.owner_id) as string | null).filter((x): x is string => Boolean(x)))];
  await notify(db, org, who.filter((x) => officers.has(x)), { title: "Something you were asked to do is due", href: "/field" });
  await notify(db, org, who.filter((x) => !officers.has(x)), { title: "Incident follow-up is due", href: "/office/incidents?show=late" });
  return rows.length;
}

/**
 * Each morning: incidents where someone was hurt and nobody has yet decided whether RIDDOR applies. Reminds the case owner (or the site's
 * supervisors) three days before and on the day of the usual 10-day limit, and again on the 15-day limit for over-seven-day injuries.
 */
export async function remindRiddor(db: PoolClient, org: string): Promise<number> {
  const day = today(), rows = (await db.query("select r.id, r.site_id, r.occurred_at, r.data, k.owner_id from incident_cases k join records r on r.id = k.record_id where k.closed_at is null and coalesce(k.hse->>'choice', '') = '' and r.occurred_at > now() - interval '20 days' and r.data ? 'details'")).rows;
  let sent = 0;
  for (const r of rows) {
    const h = hseCheck(r.data.details, localParts(r.occurred_at).date);
    if (!h || ![addDays(h.by, -3), h.by, h.later].includes(day)) continue;
    const who = r.owner_id ? [r.owner_id] : await peopleCovering(db, r.site_id, ["supervisor", "administrator"]);
    await notify(db, org, who, { title: day === h.later ? "Last day for an over-seven-day RIDDOR report" : `RIDDOR decision due ${day === h.by ? "today" : `by ${h.by}`}`, body: `${h.why} Decide whether the HSE has to be told.`, href: `/office/records/${r.id}` });
    sent += 1;
  }
  return sent;
}

// ------------------------------------------------------------------------------------------------------------------ Follow-up
export type Police = { state?: keyof typeof policeStates; force?: string; how?: keyof typeof policeHow; reference?: string; officer?: string; on?: string | null };
export type Hse = { choice?: keyof typeof hseChoices; category?: string; due?: string; late?: boolean; reference?: string; on?: string | null; why?: string; by?: string };
export type CaseRow = { record_id: string; stage: CaseStage; owner_id: string | null; owner: string | null; due_on: string | null; cause: string; outcome: string; lessons: string; police: Police; hse: Hse; opened_at: Date; closed_at: Date | null; version: number };
export type ActionRow = { id: string; record_id: string; title: string; detail: string; person_id: string | null; person: string | null; due_on: string | null; status: "open" | "done" | "cancelled"; note: string; ended_at: Date | null; ended: string | null };
const caseSql = "select k.*, to_char(k.due_on, 'YYYY-MM-DD') as due_on, o.display_name as owner from incident_cases k left join people o on o.id = k.owner_id";
const openCase = async (db: PoolClient, org: string, id: string, owner: string | null) => (await db.query("insert into incident_cases (record_id, organisation_id, owner_id) values ($1, $2, $3) on conflict do nothing", [id, org, owner])).rowCount;
/** The incident, for someone who may review it. Every change to a follow-up starts here, so none can be made to a report the person could not open. */
async function reviewed({ p, db }: Ctx, id: string): Promise<RecordRow> {
  need(p, "record.review");
  const r = await loadRecord(db, p, id, true);
  if (r.type !== "incident" || r.status === "draft") throw new HttpError(400, "That is not an incident");
  return r;
}
async function lockCase(db: PoolClient, id: string, version: number): Promise<CaseRow> {
  const k = (await db.query<CaseRow>(`${caseSql} where k.record_id = $1 for update of k`, [id])).rows[0];
  if (!k) throw notFoundError("That follow-up");
  if (k.version !== version) throw new HttpError(409, "Someone else has changed this follow-up since you opened the page. Reload it to see the latest.", { code: "stale" });
  return k;
}
const start = action(z.object({ id: z.uuid() }), async (ctx, { id }) => { const r = await reviewed(ctx, id); if (await openCase(ctx.db, ctx.p.organisationId, id, ctx.p.id)) { await log(ctx.db, ctx.p.organisationId, id, ctx.p.id, "Started a follow-up"); await ctx.audit("incident.follow_up_started", { type: "record", id }, { reference: r.reference }); } });
const text = (n: number) => z.string().trim().max(n).default("");
const saveCase = action(z.object({ id: z.uuid(), version: z.coerce.number().int(), stage: z.enum(keys(caseStages)), ownerId: one, dueOn: day, cause: text(2000), outcome: text(2000), lessons: text(2000) }), async (ctx, i) => {
  const { p, db, audit } = ctx, r = await reviewed(ctx, i.id), k = await lockCase(db, i.id, i.version);
  if (i.ownerId && i.ownerId !== k.owner_id && !(await db.query("select 1 from people where id = $1 and active and role in ('supervisor', 'administrator') and (role = 'administrator' or $2::uuid is null or $2 = any(site_ids))", [i.ownerId, r.site_id])).rowCount) throw new HttpError(400, "Choose someone who can review incidents at this site", { issues: [{ path: "ownerId", message: "Choose from the list" }] });
  if (i.stage === "closed" && k.stage !== "closed") {
    if (i.outcome.length < 5) throw new HttpError(400, "Say how it ended before you close it", { issues: [{ path: "outcome", message: "Say how it ended" }] });
    const left = (await db.query("select count(*)::int as n from incident_actions where record_id = $1 and status = 'open'", [i.id])).rows[0].n;
    if (left) throw new HttpError(409, `${left} action${left === 1 ? " is" : "s are"} still open. Finish or cancel ${left === 1 ? "it" : "them"} first.`);
    if (r.data.details && hseCheck(r.data.details, localParts(r.occurred_at).date) && !k.hse.choice) throw new HttpError(409, "Someone was hurt. Decide whether the HSE has to be told before you close this.");
  }
  await db.query("update incident_cases set stage = $2, owner_id = $3, due_on = $4, cause = $5, outcome = $6, lessons = $7, closed_at = case when $2 = 'closed' then coalesce(closed_at, now()) end, version = version + 1 where record_id = $1", [i.id, i.stage, i.ownerId ?? null, i.dueOn ?? null, i.cause, i.outcome, i.lessons]);
  if (i.stage !== k.stage) await log(db, p.organisationId, i.id, p.id, i.stage === "closed" ? "Closed the follow-up" : k.stage === "closed" ? "Opened it again" : `Follow-up: ${caseStages[i.stage][0].toLowerCase()}`, i.stage === "closed" ? i.outcome : "");
  if (i.ownerId && i.ownerId !== k.owner_id) { await log(db, p.organisationId, i.id, p.id, "Passed it on", (await db.query("select display_name as n from people where id = $1", [i.ownerId])).rows[0].n); if (i.ownerId !== p.id) await notify(db, p.organisationId, [i.ownerId], { title: "An incident has been passed to you", body: r.reference, href: `/office/records/${i.id}` }); }
  await audit("incident.follow_up_changed", { type: "record", id: i.id }, { stage: i.stage, owner: i.ownerId ?? null });
});
const addAction = action(z.object({ id: z.uuid(), title: z.string().trim().min(3, "Say what has to be done").max(160), detail: text(1000), personId: one, dueOn: day }), async (ctx, i) => {
  const { p, db, audit } = ctx, r = await reviewed(ctx, i.id);
  const who = i.personId ? (await db.query("select id, role, display_name as name from people where id = $1 and active and (role = 'administrator' or $2::uuid is null or $2 = any(site_ids))", [i.personId, r.site_id])).rows[0] : null;
  if (i.personId && !who) throw new HttpError(400, "Choose someone who works at this site", { issues: [{ path: "personId", message: "Choose from the list" }] });
  if ((await db.query("select stage from incident_cases where record_id = $1", [i.id])).rows[0]?.stage === "closed") throw new HttpError(409, "The follow-up is closed. Open it again first.");
  await openCase(db, p.organisationId, i.id, p.id);
  const id = (await db.query("insert into incident_actions (organisation_id, record_id, title, detail, person_id, due_on) values ($1, $2, $3, $4, $5, $6) returning id", [p.organisationId, i.id, i.title, i.detail, i.personId ?? null, i.dueOn ?? null])).rows[0].id;
  await log(db, p.organisationId, i.id, p.id, "Added an action", `${i.title}${who ? `, for ${who.name}` : ""}${i.dueOn ? `, by ${dateText(i.dueOn)}` : ""}`);
  if (who && who.id !== p.id) await notify(db, p.organisationId, [who.id], { title: "You have been asked to do something", body: i.title, href: who.role === "officer" ? "/field" : `/office/records/${i.id}` });
  await audit("incident.action_added", { type: "record", id: i.id }, { action: id });
  return { id };
});
/** Whoever it was given to can finish it, officers included, without seeing the report. */
const endAction = action(z.object({ id: z.uuid(), to: z.enum(["done", "cancelled"]), note: text(500) }), async (ctx, i) => {
  const { p, db, audit } = ctx, a = (await db.query("select * from incident_actions where id = $1 for update", [i.id])).rows[0] as ActionRow | undefined;
  if (!a) throw notFoundError("That action");
  if (a.person_id !== p.id || i.to === "cancelled") await reviewed(ctx, a.record_id).catch((e) => { throw e instanceof HttpError && e.status !== 400 ? notFoundError("That action") : e; });
  if (a.status !== "open") { if (a.status === i.to) return; throw new HttpError(409, "That action has already been finished"); }
  if (i.to === "cancelled" && i.note.length < 3) throw new HttpError(400, "Say why it is not needed", { issues: [{ path: "note", message: "Say why it is not needed" }] });
  await db.query("update incident_actions set status = $2, note = $3, ended_by = $4, ended_at = now() where id = $1", [i.id, i.to, i.note, p.id]);
  await log(db, p.organisationId, a.record_id, p.id, i.to === "done" ? "Finished an action" : "Cancelled an action", `${a.title}${i.note ? `. ${i.note}` : ""}`);
  await audit(`incident.action_${i.to}`, { type: "record", id: a.record_id }, { action: i.id });
  const owner = (await db.query("select owner_id from incident_cases where record_id = $1", [a.record_id])).rows[0]?.owner_id;
  if (owner && owner !== p.id) await notify(db, p.organisationId, [owner], { title: i.to === "done" ? "An action is finished" : "An action was cancelled", body: a.title, href: `/office/records/${a.record_id}` });
});
const note = action(z.object({ id: z.uuid(), body: z.string().trim().min(3, "Write the note").max(2000) }), async (ctx, i) => { await reviewed(ctx, i.id); await log(ctx.db, ctx.p.organisationId, i.id, ctx.p.id, "Note", i.body); await ctx.audit("incident.note_added", { type: "record", id: i.id }); });
async function keep(ctx: Ctx, id: string, column: "police" | "hse", value: object, what: string, said: string) {
  await openCase(ctx.db, ctx.p.organisationId, id, ctx.p.id);
  await ctx.db.query(`update incident_cases set ${column} = $2, version = version + 1 where record_id = $1`, [id, JSON.stringify(value)]);
  await log(ctx.db, ctx.p.organisationId, id, ctx.p.id, what, said); await ctx.audit(`incident.${column}`, { type: "record", id });
}
const past = (on: string | null | undefined) => { if (on && on > today()) throw new HttpError(400, "That date is in the future", { issues: [{ path: "on", message: "That date is in the future" }] }); };
const police = action(z.object({ id: z.uuid(), state: z.enum(keys(policeStates)), force: text(120), how: z.enum(keys(policeHow)).or(z.literal("")).default(""), reference: text(60), officer: text(120), on: day }), async (ctx, { id, ...v }) => {
  await reviewed(ctx, id); past(v.on);
  await keep(ctx, id, "police", { ...v, how: v.how || undefined }, `Police: ${policeStates[v.state].toLowerCase()}`, [v.force, v.reference && `Reference ${v.reference}`, v.officer].filter(Boolean).join(", "));
});
const hse = action(z.object({ id: z.uuid(), choice: z.enum(keys(hseChoices), "Choose one"), category: z.preprocess((x) => (x === "" ? undefined : x), z.enum(keys(riddorCategories)).optional()), reference: text(60), on: day, why: text(1000) }), async (ctx, { id, ...v }) => {
  const r = await reviewed(ctx, id); past(v.on);
  if (v.choice === "not-needed" && v.why.length < 5) throw new HttpError(400, "Say how you decided", { issues: [{ path: "why", message: "Say how you decided" }] });
  if (v.choice === "reported" && !v.on) throw new HttpError(400, "Say when it was reported", { issues: [{ path: "on", message: "Say when it was reported" }] });
  if (v.on && v.on < localParts(r.occurred_at).date) throw new HttpError(400, "That is before the incident happened", { issues: [{ path: "on", message: "That is before it happened" }] });
  // RIDDOR: the deadline comes from the category, worked out here. A report needs its F2508 reference and date, and the deadline is kept with the record.
  if (v.choice === "reported" && !v.category) throw new HttpError(400, "Choose what kind of RIDDOR report it was", { issues: [{ path: "category", message: "Choose the kind of report" }] });
  if (v.choice === "reported" && v.reference.length < 3) throw new HttpError(400, "Enter the HSE (F2508) reference", { issues: [{ path: "reference", message: "Enter the HSE reference" }] });
  const deadline = v.category ? riddorDeadline(v.category, localParts(r.occurred_at).date) : null;
  Object.assign(v, deadline ? { due: deadline.due, late: !!v.on && v.on > deadline.due } : {});
  await keep(ctx, id, "hse", { ...v, by: ctx.p.name }, hseChoices[v.choice], [v.reference && `Reference ${v.reference}`, v.why].filter(Boolean).join(". "));
});

// ------------------------------------------------------------------------------------------------------------------ The client
/** Clients who could read it: a running contract for the site, and a login that covers it. */
const readers = async (db: PoolClient, siteId: string) => (await db.query("select distinct u.id, u.email, u.name, c.title as client from client_users u join items c on c.id = u.client_id and c.kind = 'client' and c.status = 'active' join items k on k.kind = 'contract' and k.status = 'active' and k.site_id = $1 and (k.expires_on is null or k.expires_on >= current_date) and lower(k.data->>'client') = lower(c.title) where u.status = 'active' and $1 = any(u.site_ids) order by u.name", [siteId])).rows as { id: string; email: string; name: string; client: string }[];
const share = action(z.object({ id: z.uuid(), summary: z.string().trim().min(20, "Write a sentence or two for the client").max(4000), showPlace: z.boolean().default(false), email: z.boolean().default(false) }), async (ctx, i) => {
  const { p, db, audit } = ctx, r = await reviewed(ctx, i.id);
  if (!p.has("clients")) throw refuse("Client accounts are not switched on");
  if (r.sensitivity !== "standard") throw refuse("Restricted records are never shown to clients");
  // Whoever wrote the report never approves it, so by now two people have looked at it.
  if (!["approved", "locked", "archived"].includes(r.status)) throw new HttpError(409, "Approve the report before the client sees anything about it");
  if (!r.site_id) throw new HttpError(409, "This incident was not at a site, so there is no client to show it to");
  const names = whole(r.data.details!).people.map((x) => x.name.trim()).filter((x) => x.length > 2), slip = names.find((x) => i.summary.toLowerCase().includes(x.toLowerCase()));
  if (slip) throw new HttpError(400, `Take out the name “${slip}”. Clients do not need to know who was involved.`, { issues: [{ path: "summary", message: "This names someone in the report" }] });
  await db.query("insert into incident_shares (record_id, organisation_id, site_id, summary, show_place, shared_by) values ($1, $2, $3, $4, $5, $6) on conflict (record_id) do update set summary = excluded.summary, show_place = excluded.show_place, shared_by = excluded.shared_by, shared_at = now(), withdrawn_at = null, seen_at = null", [i.id, p.organisationId, r.site_id, i.summary, i.showPlace, p.id]);
  const to = i.email ? await readers(db, r.site_id) : [];
  for (const u of to) await db.query("insert into outbox (organisation_id, channel, payload) values ($1, 'email', $2)", [p.organisationId, JSON.stringify({ to: u.email, subject: `An incident report from ${p.organisationName}`, kind: "Client account", guest: true, name: u.name, heading: "There is an incident report for you", text: `${p.organisationName} has shared a report about something that happened at one of your sites. Sign in to read it.`, facts: [["Reference", r.reference]], action: "Read the report", link: `${process.env.PUBLIC_URL ?? ""}/client?org=${p.organisationSlug}`, warning: "The details are not in this email, to keep them private." } satisfies Letter & { to: string })]);
  await log(db, p.organisationId, i.id, p.id, "Shared with the client", `${i.summary}${to.length ? `\nEmailed ${to.map((u) => u.name).join(", ")}` : ""}`);
  await audit("incident.shared", { type: "record", id: i.id }, { emailed: to.length });
  return { emailed: to.length };
});
const unshare = action(z.object({ id: z.uuid() }), async (ctx, { id }) => { await reviewed(ctx, id); if (!(await ctx.db.query("update incident_shares set withdrawn_at = now() where record_id = $1 and withdrawn_at is null", [id])).rowCount) throw notFoundError("That"); await log(ctx.db, ctx.p.organisationId, id, ctx.p.id, "Stopped sharing with the client"); await ctx.audit("incident.unshared", { type: "record", id }); });
export type ClientIncident = { id: string; reference: string; kind: string; when: Date; place: string | null; summary: string; police: boolean; stage: "open" | "closed" | null; shared_at: Date };
/** What a signed-in client reads: the summary, never the report, and never a name. Called only from the client's own pages, for a site already checked. */
export async function clientIncidents(db: PoolClient, siteId: string, from: string, to: string): Promise<ClientIncident[]> {
  const rows = (await db.query("select r.id, r.reference, r.occurred_at, r.data->'details' as d, h.summary, h.show_place, h.shared_at, k.stage, k.police from incident_shares h join records r on r.id = h.record_id left join incident_cases k on k.record_id = r.id where h.site_id = $1 and h.withdrawn_at is null and r.site_id = $1 and r.sensitivity = 'standard' and r.status in ('approved', 'locked', 'archived') and r.occurred_at >= $2 and r.occurred_at < $3 order by r.occurred_at desc limit 200", [siteId, fromLondon(from, "00:00"), fromLondon(addDays(to, 1), "00:00")])).rows;
  if (rows.length) await db.query("update incident_shares set seen_at = now() where record_id = any($1::uuid[]) and seen_at is null", [rows.map((r) => r.id)]);
  return rows.map((r) => { const d = whole(r.d as IncidentDetails); return { id: r.id, reference: r.reference, kind: kindName(d), when: r.occurred_at, place: r.show_place ? d.place || null : null, summary: r.summary, police: d.actions.includes("police") || d.actions.includes("attended") || !["not-reported", undefined].includes((r.police as Police | null)?.state), stage: r.stage ? (r.stage === "closed" ? "closed" : "open") : null, shared_at: r.shared_at }; });
}

// ------------------------------------------------------------------------------------------------------------------ Reading
const apart = action(z.object({ id: z.uuid(), other: z.uuid() }), async (ctx, i) => { await reviewed(ctx, i.id); await loadRecord(ctx.db, ctx.p, i.other); await ctx.db.query("insert into link_refusals (organisation_id, a, b, created_by) values ($1, least($2::uuid, $3::uuid), greatest($2::uuid, $3::uuid), $4) on conflict do nothing", [ctx.p.organisationId, i.id, i.other, ctx.p.id]); });
export const incidentActions = { "incident.type": saveType, "incident.type_remove": removeType, "incident.starters": addStarters, "incident.rule": saveRule, "incident.rule_remove": removeRule, "incident.usual_rules": usualRules, "incident.follow": start, "incident.case": saveCase, "incident.action": addAction, "incident.action_end": endAction, "incident.note": note, "incident.police": police, "incident.hse": hse, "incident.share": share, "incident.unshare": unshare, "incident.apart": apart };

const actionSql = "select a.*, to_char(a.due_on, 'YYYY-MM-DD') as due_on, w.display_name as person, e.display_name as ended from incident_actions a left join people w on w.id = a.person_id left join people e on e.id = a.ended_by";
export type Suggestion = { id: string; reference: string; title: string; when: Date; site: string | null; why: string[] };
/** Everything beside the report itself, for whoever reviews it. */
export const incidentFile = (p: Principal, id: string) => inTenant(p, async ({ db }) => {
  need(p, "record.review");
  const r = await loadRecord(db, p, id);
  if (r.type !== "incident") return null;
  const k = (await db.query<CaseRow>(`${caseSql} where k.record_id = $1`, [id])).rows[0] ?? null, actions = (await db.query<ActionRow>(`${actionSql} where a.record_id = $1 order by a.status = 'open' desc, a.due_on nulls last, a.created_at`, [id])).rows;
  const history = (await db.query("select l.id, l.what, l.note, l.created_at, w.display_name as who from incident_log l left join people w on w.id = l.person_id where l.record_id = $1 order by l.id desc limit 300", [id])).rows as { id: string; what: string; note: string; created_at: Date; who: string | null }[];
  const shared = (await db.query("select h.summary, h.show_place, h.shared_at, h.seen_at, h.withdrawn_at, w.display_name as who from incident_shares h join people w on w.id = h.shared_by where h.record_id = $1", [id])).rows[0] as { summary: string; show_place: boolean; shared_at: Date; seen_at: Date | null; withdrawn_at: Date | null; who: string } | undefined;
  const people = (await db.query("select id, display_name as name, role from people where active and (role = 'administrator' or $1::uuid is null or $1 = any(site_ids)) order by 2", [r.site_id])).rows as { id: string; name: string; role: string }[];
  const clients = p.has("clients") && r.site_id ? await readers(db, r.site_id) : [];
  return { k, actions, history, shared: shared ?? null, clients, owners: people.filter((x) => ["supervisor", "administrator"].includes(x.role)), people, hse: r.data.details ? hseCheck(r.data.details, localParts(r.occurred_at).date) : null, suggestions: r.data.details ? await suggest(db, p, r) : [] };
});
/** Compares with the last year of incidents this person may already read, and no others. */
async function suggest(db: PoolClient, p: Principal, r: RecordRow): Promise<Suggestion[]> {
  const v = visible(p, 3), me = { id: r.id, site_id: r.site_id, occurred_at: r.occurred_at, details: r.data.details! };
  if (!whole(me.details).people.length && !whole(me.details).vehicles.length) return [];
  const rows = (await db.query(`select r.id, r.reference, r.title, r.occurred_at, r.site_id, s.name as site, r.data->'details' as details from records r left join sites s on s.id = r.site_id where r.type = 'incident' and r.id <> $1 and r.status <> 'draft' and r.data ? 'details' and r.occurred_at between $2::timestamptz - interval '1 year' and $2::timestamptz + interval '1 year' and ${v.sql}
      and (jsonb_array_length(r.data->'details'->'people') > 0 or jsonb_array_length(r.data->'details'->'vehicles') > 0) and not exists (select 1 from record_links l where (l.a = r.id and l.b = $1) or (l.b = r.id and l.a = $1)) and not exists (select 1 from link_refusals l where (l.a = r.id and l.b = $1) or (l.b = r.id and l.a = $1)) order by r.occurred_at desc limit 2000`, [r.id, r.occurred_at, ...v.params])).rows;
  return rows.map((x) => ({ x, c: connection(me, x) })).filter((y) => y.c.score >= 4).sort((a, b) => b.c.score - a.c.score).slice(0, 5).map(({ x, c }) => ({ id: x.id, reference: x.reference, title: x.title, when: x.occurred_at, site: x.site, why: c.why }));
}
/** Actions given to this person, for their own screens. Only the words of the action: not the report it came from. */
export const myIncidentActions = async (db: PoolClient, p: Principal) => (await db.query("select a.id, a.title, a.detail, to_char(a.due_on, 'YYYY-MM-DD') as due_on, r.reference from incident_actions a join records r on r.id = a.record_id where a.person_id = $1 and a.status = 'open' order by a.due_on nulls last, a.created_at", [p.id])).rows as { id: string; title: string; detail: string; due_on: string | null; reference: string }[];

export const shows = { review: "To review", open: "Being followed up", late: "Late", mine: "Mine", all: "All" } as const;
export type Show = keyof typeof shows;
export type BoardRow = { id: string; reference: string; title: string; status: RecordRow["status"]; priority: Level; site: string | null; author: string; occurred_at: Date; created_at: Date; details: IncidentDetails | null; stage: CaseStage | null; owner: string | null; due_on: string | null; open: number; late: number; shared: boolean };
export type BoardFind = { show: Show; site?: string; kind?: IncidentKind; q?: string };
export const incidentBoard = (p: Principal, f: BoardFind) => inTenant(p, async ({ db }) => {
  if (!(p.can("record.review") || p.can("live.read"))) throw refuse();
  const v = visible(p, 1), n = v.params.length, base = `from records r join people a on a.id = r.author_id left join sites s on s.id = r.site_id left join incident_cases k on k.record_id = r.id left join people o on o.id = k.owner_id
    left join lateral (select count(*)::int as open, count(*) filter (where due_on < $${n + 1}::date)::int as late from incident_actions x where x.record_id = r.id and x.status = 'open') x on true where r.type = 'incident' and r.status not in ('draft', 'archived') and ${v.sql}`;
  const late = `((k.stage <> 'closed' and k.due_on < $${n + 1}::date) or x.late > 0 or (r.status = 'pending' and r.created_at < now() - interval '1 day'))`, tests: Record<Show, string> = { review: "r.status = 'pending'", open: "k.stage <> 'closed'", late, mine: `((k.owner_id = $1 and k.stage <> 'closed') or exists (select 1 from incident_actions y where y.record_id = r.id and y.status = 'open' and y.person_id = $1))`, all: "true" };
  const params = [...v.params, today(), f.site ?? null, f.kind ?? null, f.q ? `%${f.q.replace(/[\\%_]/g, "\\$&")}%` : null], filter = `($${n + 2}::uuid is null or r.site_id = $${n + 2}) and ($${n + 3}::text is null or r.data->'details'->>'kind' = $${n + 3}) and ($${n + 4}::text is null or (r.title || ' ' || r.reference || ' ' || r.body || ' ' || coalesce(r.data->'details'->>'typeName', '') || ' ' || coalesce(k.police->>'reference', '')) ilike $${n + 4})`;
  const counts = (await db.query(`select ${keys(shows).map((s) => `count(*) filter (where ${tests[s]})::int as "${s}"`).join(", ")} ${base} and ${filter}`, params)).rows[0] as Record<Show, number>;
  const rows = (await db.query<BoardRow>(`select r.id, r.reference, r.title, r.status, r.priority, s.name as site, a.display_name as author, r.occurred_at, r.created_at, r.data->'details' as details, k.stage, o.display_name as owner, to_char(k.due_on, 'YYYY-MM-DD') as due_on, x.open, x.late, exists (select 1 from incident_shares h where h.record_id = r.id and h.withdrawn_at is null) as shared
    ${base} and ${filter} and ${tests[f.show]} order by ${f.show === "review" ? "case r.priority when 'critical' then 0 when 'high' then 1 else 2 end, r.created_at" : "r.occurred_at desc"} limit 200`, params)).rows;
  return { rows, counts };
});

export type Trends = { total: number; before: number; byKind: [string, number][]; bySite: [string, number][]; byWeek: { week: string; n: number }[]; hours: number[][]; places: { place: string; site: string; n: number }[]; taken: number; hurt: number; force: number; police: number; reviewHours: number | null; closeDays: number | null };
/** Counted in code from the rows this person may read, so the figures can never include a site they do not cover. */
export const incidentTrends = (p: Principal, f: { from: string; to: string; site?: string }) => inTenant(p, async ({ db }): Promise<Trends> => {
  need(p, "reports.read");
  const v = visible(p, 4), days = Math.round((Date.parse(f.to) - Date.parse(f.from)) / 86_400_000) + 1;
  const rows = (await db.query(`select r.occurred_at, r.created_at, s.name as site, r.data->'details' as d, k.opened_at, k.closed_at, k.police->>'state' as police, (select min(w.created_at) from record_versions w where w.record_id = r.id and w.status = 'approved') as approved from records r left join sites s on s.id = r.site_id left join incident_cases k on k.record_id = r.id
    where r.type = 'incident' and r.status <> 'draft' and r.occurred_at >= $1 and r.occurred_at < $2 and ($3::uuid is null or r.site_id = $3) and ${v.sql} order by r.occurred_at limit 20000`, [fromLondon(addDays(f.from, -days), "00:00"), fromLondon(addDays(f.to, 1), "00:00"), f.site ?? null, ...v.params])).rows;
  const since = fromLondon(f.from, "00:00"), now = rows.filter((r) => r.occurred_at >= since), tally = (list: string[]) => [...list.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const hours = Array.from({ length: 7 }, () => Array<number>(8).fill(0)), weeks = new Map<string, number>(), first = mondayOf(f.from), mean = (list: number[], digits: number) => (list.length ? Math.round((list.reduce((a, b) => a + b, 0) / list.length) * 10 ** digits) / 10 ** digits : null), places = new Map<string, { place: string; site: string; n: number }>();
  for (let w = first; w <= f.to; w = addDays(w, 7)) weeks.set(w, 0);
  let taken = 0, hurt = 0, force = 0, police = 0;
  for (const r of now) {
    const t = localParts(r.occurred_at), d = r.d ? whole(r.d as IncidentDetails) : null, w = mondayOf(t.date);
    hours[(new Date(`${t.date}T12:00:00Z`).getUTCDay() + 6) % 7][Math.floor(Number(t.time.slice(0, 2)) / 3)] += 1; weeks.set(w, (weeks.get(w) ?? 0) + 1);
    if (!d) continue;
    taken += d.items.filter((i) => i.outcome === "taken").reduce((n, i) => n + (i.pence ?? 0) * i.quantity, 0); if (d.injuries.length || d.flags.includes("injured")) hurt += 1; if (d.force || d.actions.includes("force")) force += 1; if (d.actions.includes("police") || d.actions.includes("attended") || (r.police && r.police !== "not-reported")) police += 1;
    const place = d.place.trim(); if (place) { const key = `${r.site}|${place.toLowerCase()}`, had = places.get(key); if (had) had.n += 1; else places.set(key, { place, site: r.site ?? "", n: 1 }); }
  }
  return { total: now.length, before: rows.length - now.length, byKind: tally(now.map((r) => (r.d ? kindName(whole(r.d)) : "Not sorted"))), bySite: tally(now.map((r) => r.site ?? "Not at a site")), byWeek: [...weeks].map(([week, n]) => ({ week, n })), hours, places: [...places.values()].filter((x) => x.n > 1).sort((a, b) => b.n - a.n).slice(0, 8), taken, hurt, force, police,
    reviewHours: mean(now.filter((r) => r.approved).map((r) => (+r.approved - +r.created_at) / 3_600_000), 1), closeDays: mean(now.filter((r) => r.closed_at).map((r) => (+r.closed_at - +r.opened_at) / 86_400_000), 1) };
});
const mondayOf = (d: string) => addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
/** Written down whenever a copy leaves the system. */
export async function copied(db: PoolClient, p: Principal, r: RecordRow, what: string) { await log(db, p.organisationId, r.id, p.id, what); await writeAudit(db, p.organisationId, p.id, "incident.downloaded", { type: "record", id: r.id }, { what }); }
export const kindList = Object.entries(incidentKinds) as [IncidentKind, string][];
export { caseSql, actionSql };
