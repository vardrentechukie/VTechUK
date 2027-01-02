import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { amountForMinutes, pickRate, type RateRecord } from "@/domain/pay-calc";
import { MAX_CYCLE, MAX_ROWS, coverTotals, coverage, generate, londonShape, mondayOf, paidMinutes, shiftKinds, span, wholeWeeks, type Cover, type Requirement, type ShiftKind, type Slot, type Stretch } from "@/domain/roster";
import { judge, notesFor, type Held, type Note } from "@/domain/shift-eligibility";
import { addDays, dateText, dayText, fromLondon, hoursText, localParts, timeText } from "@/domain/time";
import { action, inTenant, type Ctx } from "./action";
import { checkPeople, checkPeopleNoted, loadFacts, loadSites, lockPeople, rulesFor, type Conflict, type OrgRules } from "./eligibility";
import { HttpError, notFoundError, refuse } from "./errors";
import { notify, peopleCovering } from "./notify";
import { need, type Principal } from "./principal";

const kinds = shiftKinds.map(([k]) => k) as [ShiftKind, ...ShiftKind[]];
const time = z.iso.time({ precision: -1, error: "Enter a time" }), date = z.iso.date("Enter a date"), breakMinutes = z.coerce.number().int().min(0).max(240, "A break is at most 240 minutes").default(0);
const reasonText = z.string().trim().max(500).default(""), roleText = z.string().trim().max(80).default(""), qualifications = z.array(z.string().trim().min(1).max(200)).max(10).default([]), instructions = z.string().trim().max(2000).default("");
const orNone = <T extends z.ZodType>(x: T) => z.preprocess((v) => (v === "" || v === undefined ? null : v), x.nullable());
export const rules = (p: Principal): OrgRules => rulesFor(p.settings, p.has);
const soon = (start: Date) => start.getTime() - Date.now() < 12 * 3_600_000;
const manages = (p: Principal, siteId: string) => { need(p, "workforce.manage"); if (!p.siteIds.includes(siteId)) throw refuse("You are not assigned to that site"); };

// Checking and saving many shifts at once --------------------------------------------------------------------------------------------------

/** A locked rota is settled: nothing is added, moved, cancelled or taken away up to that day. Finding cover is still allowed, so a locked shift never goes unfilled. */
async function notLocked(db: PoolClient, list: readonly { siteId: string; start: Date }[]) {
  const first = new Map<string, Date>();
  for (const x of list) if (!first.has(x.siteId) || x.start < first.get(x.siteId)!) first.set(x.siteId, x.start);
  for (const r of (await db.query("select id, name, to_char(rota_locked_to, 'YYYY-MM-DD') as day from sites where id = any($1::uuid[]) and rota_locked_to is not null for share", [[...first.keys()]])).rows)
    if (localParts(first.get(r.id)!).date <= r.day) throw new HttpError(409, `The rota at ${r.name} is locked up to ${dateText(r.day)}. An administrator can unlock it.`, { code: "locked" });
}
type Details = { siteId: string; role: string; qualifications: string[]; instructions: string; overtime: boolean };
type Row = { key: string; personId: string | null; date: string; start: string; end: string; breakMinutes: number; kind: ShiftKind; role?: string; qualifications?: string[]; instructions?: string; overtime?: boolean };
type Planned = Details & { key: string; personId: string | null; start: Date; end: Date; breakMinutes: number; kind: ShiftKind; problems: Conflict[] };
type Impact = { needed: number; before: number; after: number; over: number };

const loadNeeds = async (db: PoolClient, siteIds: readonly string[], from: string, to: string): Promise<(Requirement & { contractId: string | null })[]> =>
  (await db.query("select id, site_id as \"siteId\", label, role, days, to_char(starts, 'HH24:MI') as from, to_char(ends, 'HH24:MI') as to, headcount, to_char(starts_on, 'YYYY-MM-DD') as \"startsOn\", to_char(ends_on, 'YYYY-MM-DD') as \"endsOn\", contract_id as \"contractId\" from coverage_requirements where active and site_id = any($1::uuid[]) and starts_on <= $3 and (ends_on is null or ends_on >= $2::date - 1) order by site_id, starts, label", [siteIds, from, to])).rows;
const loadCover = async (db: PoolClient, siteIds: readonly string[], from: string, to: string): Promise<(Cover & { filled: boolean; draft: boolean })[]> =>
  (await db.query("select site_id as \"siteId\", role, starts_at as start, ends_at as end, person_id is not null as filled, status = 'draft' as draft from shifts where site_id = any($1::uuid[]) and status not in ('cancelled', 'missed') and starts_at < $3 and ends_at > $2", [siteIds, fromLondon(from, "00:00"), fromLondon(addDays(to, 1), "00:00")])).rows;

/** Every row with everything wrong with it. People are checked against the shifts they have and against the others in the same batch. */
async function assess(db: PoolClient, d: Details, rows: readonly Row[], r: OrgRules, now = new Date()): Promise<{ list: Planned[]; impact: Impact | null }> {
  const list: Planned[] = rows.map((x) => ({ ...d, role: x.role ?? d.role, qualifications: x.qualifications ?? d.qualifications, instructions: x.instructions ?? d.instructions, overtime: x.overtime ?? d.overtime, key: x.key, personId: x.personId, breakMinutes: x.breakMinutes, kind: x.kind, ...span(x.date, x.start, x.end), problems: [] }));
  const first = new Date(Math.min(...list.map((x) => +x.start))), last = new Date(Math.max(...list.map((x) => +x.end)));
  const facts = await loadFacts(db, list.flatMap((x) => x.personId ?? []), first, last, r), site = (await loadSites(db, [d.siteId])).get(d.siteId);
  if (!site) throw notFoundError("That site");
  const batch = new Map<string, Held[]>();
  for (const x of list) if (x.personId) batch.set(x.personId, [...(batch.get(x.personId) ?? []), { id: x.key, siteId: d.siteId, start: x.start, end: x.end, breakMinutes: x.breakMinutes }]);
  for (const x of list) {
    if (x.start < now) x.problems.push({ rule: "past", message: "That time has already passed.", blocking: true });
    if (x.breakMinutes >= (+x.end - +x.start) / 60_000) x.problems.push({ rule: "break", message: "The break is as long as the shift.", blocking: true });
    if (!x.personId) continue;
    const f = facts.get(x.personId);
    if (!f) { x.problems.push({ rule: "unknown", message: "That person was not found.", blocking: true }); continue; }
    x.problems.push(...judge({ ...x, except: [x.key] }, { ...f, others: [...f.others, ...batch.get(x.personId)!] }, site, r));
  }
  const a = localParts(first).date, b = localParts(last).date, needs = await loadNeeds(db, [d.siteId], a, b);
  if (!needs.length) return { list, impact: null };
  const have = await loadCover(db, [d.siteId], a, b), filled = have.filter((x) => x.filled), after = coverage(needs, [...have, ...list], a, b);
  for (const x of list) if (after.some((s) => s.short < 0 && s.start < x.end && s.end > x.start)) x.problems.push({ rule: "over-cover", message: "The site would have more people than it needs for part of this shift.", blocking: false });
  const before = coverTotals(coverage(needs, filled, a, b));
  return { list, impact: { needed: before.needed, before: before.short, after: coverTotals(coverage(needs, [...filled, ...list.filter((x) => x.personId)], a, b)).short, over: coverTotals(after).over } };
}
const overtimeCost = (minutes: number, rate: { ratePence: number; overtimePercent: number | null }, overtime: boolean) => amountForMinutes(minutes, rate.ratePence, overtime ? (rate.overtimePercent ?? 100) : 100);
/** Basic pay for the plan, for people allowed to see pay. Night, weekend and holiday rates come later, in the pay run. */
async function labourCost(db: PoolClient, p: Principal, list: readonly Planned[], siteId?: string): Promise<{ pence: number; without: number } | null> {
  if (!p.can("payroll.manage") || !p.has("payroll")) return null;
  const rates: RateRecord[] = (await db.query("select id, reference, scope, person_id, job_title, site_id, hourly_pence, overtime_multiplier, to_char(starts_on, 'YYYY-MM-DD') as day, active from pay_rates")).rows.map((r) => ({ id: r.id, reference: r.reference, scope: r.scope, employeeId: r.person_id, role: r.job_title, siteId: r.site_id, hourly: r.hourly_pence / 100, overtimeMultiplier: r.overtime_multiplier, from: r.day, status: r.active ? "active" : "ended" }));
  const jobs = new Map((await db.query("select id, job_title from people where id = any($1::uuid[])", [list.flatMap((x) => x.personId ?? [])])).rows.map((x) => [x.id as string, x.job_title as string]));
  let pence = 0, without = 0;
  for (const x of list) { const rate = x.personId ? pickRate(rates, { id: x.personId, jobTitle: jobs.get(x.personId) || null }, localParts(x.start).date, siteId) : null; if (rate) pence += overtimeCost(paidMinutes(x), rate, x.overtime); else without += 1; }
  return { pence, without };
}

const rowInput = z.object({ key: z.string().min(1).max(80), personId: orNone(z.uuid()), date, start: time, end: time, breakMinutes, kind: z.enum(kinds).default("day"), role: roleText.unwrap().optional(), qualifications: qualifications.unwrap().optional(), instructions: instructions.unwrap().optional(), overtime: z.boolean().optional() });
const details = z.object({ siteId: z.uuid("Choose a site"), role: roleText, qualifications, instructions, overtime: z.coerce.boolean().default(false) });
const planInput = details.extend({ rows: z.array(rowInput).min(1, "There are no shifts to check").max(MAX_ROWS, `Plan up to ${MAX_ROWS} shifts at a time`).refine((r) => new Set(r.map((x) => x.key)).size === r.length, "Two rows have the same key") });
const summary = (list: readonly Planned[]) => ({ shifts: list.length, open: list.filter((x) => !x.personId).length, people: new Set(list.flatMap((x) => x.personId ?? [])).size, minutes: list.reduce((n, x) => n + paidMinutes(x), 0) });

/** Looks only. Nothing is saved, and the answer is worked out again when it is. */
const preview = action(planInput, async ({ p, db }, i) => {
  manages(p, i.siteId);
  const { list, impact } = await assess(db, i, i.rows, rules(p));
  return { rows: list.map((x) => ({ key: x.key, problems: x.problems })), totals: summary(list), impact, cost: await labourCost(db, p, list, i.siteId) };
});

type Saved = { id: string; personId: string | null; start: Date };
/** Writes shifts with their assignments, accepted warnings and history. Checks come first and are the caller's job. */
async function store(db: PoolClient, org: string, actor: string | null, list: readonly Planned[], o: { publish: boolean; reason: string; runId?: string; templateId?: string | null; note?: (x: Planned) => object }): Promise<Saved[]> {
  const rows = list.map((x) => ({ id: randomUUID(), site_id: x.siteId, person_id: x.personId, starts_at: x.start, ends_at: x.end, break_minutes: x.breakMinutes, overtime: x.overtime, role: x.role, kind: x.kind, qualifications: x.qualifications, instructions: x.instructions }));
  await db.query(`insert into shifts (organisation_id, id, site_id, person_id, starts_at, ends_at, break_minutes, overtime, role, kind, qualifications, instructions, status, published_at, assigned_at, run_id, template_id, updated_by)
    select $1, r.id, r.site_id, r.person_id, r.starts_at, r.ends_at, r.break_minutes, r.overtime, r.role, r.kind, r.qualifications, r.instructions, $3, case when $3 = 'scheduled' then now() end, case when r.person_id is not null then now() end, $4, $5, $6
    from jsonb_to_recordset($2::jsonb) as r (id uuid, site_id uuid, person_id uuid, starts_at timestamptz, ends_at timestamptz, break_minutes integer, overtime boolean, role text, kind text, qualifications text[], instructions text)`, [org, JSON.stringify(rows), o.publish ? "scheduled" : "draft", o.runId ?? null, o.templateId ?? null, actor]);
  await db.query("insert into shift_assignments (organisation_id, shift_id, person_id, assigned_by) select $1, r.id, r.person_id, $3 from jsonb_to_recordset($2::jsonb) as r (id uuid, person_id uuid) where r.person_id is not null", [org, JSON.stringify(rows), actor]);
  const accepted = list.flatMap((x, n) => (x.personId ? x.problems.filter((c) => !c.blocking).map((c) => ({ shift: rows[n].id, person: x.personId, rule: c.rule, message: c.message })) : []));
  if (accepted.length) await keepExceptions(db, org, actor!, o.reason, accepted);
  await db.query("insert into audit_events (organisation_id, actor_id, action, target_type, target_id, detail) select $1, $2, 'shift.created', 'shift', r.id, r.detail from jsonb_to_recordset($3::jsonb) as r (id uuid, detail jsonb)",
    [org, actor, JSON.stringify(rows.map((r, n) => ({ id: r.id, detail: { person: r.person_id, ...(o.runId && { run: o.runId }), ...(!o.publish && { draft: true }), ...(list[n].problems.some((c) => !c.blocking) && { warningsAccepted: list[n].problems.map((c) => c.message), reason: o.reason }), ...o.note?.(list[n]) } })))]);
  return rows.map((r) => ({ id: r.id, personId: r.person_id, start: r.starts_at }));
}
async function keepExceptions(db: PoolClient, org: string, actor: string, reason: string, list: readonly { shift: string; person: string | null; rule: string; message: string }[]) {
  await db.query("insert into shift_exceptions (organisation_id, shift_id, person_id, rule, message, reason, accepted_by) select $1, r.shift, r.person, r.rule, r.message, $3, $4 from jsonb_to_recordset($2::jsonb) as r (shift uuid, person uuid, rule text, message text)", [org, JSON.stringify(list), reason, actor]);
}
/** One message each, however many shifts. */
async function tellNew(db: PoolClient, org: string, saved: readonly Saved[]) {
  const by = new Map<string, Date[]>();
  for (const s of saved) if (s.personId) by.set(s.personId, [...(by.get(s.personId) ?? []), s.start]);
  for (const many of [false, true]) for (const near of [false, true]) await notify(db, org, [...by].filter(([, d]) => d.length > 1 === many && d.some(soon) === near).map(([id]) => id), { title: many ? "You have new shifts" : "You have a new shift", href: "/field/shifts", now: near });
}
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** Each different problem once, the ones that stop a shift first. */
const found = (list: readonly Planned[]): Conflict[] => [...new Map(list.flatMap((x) => x.problems).map((c) => [`${c.rule} ${c.message}`, c])).values()].sort((a, b) => Number(b.blocking) - Number(a.blocking)).slice(0, 20);
/** Refuses anything blocked, and warnings nobody has given a reason for. */
function clear(list: readonly Planned[], reason: string) {
  const blocked = list.filter((x) => x.problems.some((c) => c.blocking)), warned = list.filter((x) => x.problems.length), text = (x: Planned, blocking: boolean) => x.problems.filter((c) => c.blocking === blocking).map((c) => c.message).join(" ");
  if (blocked.length) throw new HttpError(409, list.length === 1 ? text(blocked[0], true) : `${plural(blocked.length, "shift")} cannot be saved. The first: ${dayText(blocked[0].start)}. ${text(blocked[0], true)}`, { code: "blocked", conflicts: found(blocked) });
  if (warned.length && reason.length < 5) throw new HttpError(409, `${list.length === 1 ? text(warned[0], false) : `${plural(warned.length, "shift")} ${warned.length === 1 ? "has" : "have"} a warning.`} Give a reason to go ahead.`, { code: "warnings", conflicts: found(warned), issues: [{ path: "reason", message: "Say why this is all right to go ahead" }] });
}

const createRun = action(planInput.extend({ id: z.uuid(), publish: z.boolean(), reason: reasonText, source: z.enum(["pattern", "copy"]).default("pattern"), templateId: orNone(z.uuid()) }), async ({ p, db, audit }, i) => {
  manages(p, i.siteId);
  const { id, ...rest } = i, fingerprint = createHash("sha256").update(JSON.stringify(rest)).digest("hex");
  // The same id sent twice, even at the same moment, makes one rota. The second is told what the first one did.
  await db.query("select pg_advisory_xact_lock(hashtext($1))", [id]);
  const made = (await db.query("select created_by, fingerprint, shifts_made, minutes, published from roster_runs where id = $1", [id])).rows[0];
  if (made) { if (made.created_by !== p.id || made.fingerprint !== fingerprint) throw new HttpError(409, "That rota has already been saved with different shifts. Start a new one."); return { id, shifts: made.shifts_made, minutes: made.minutes, published: made.published, repeat: true }; }
  await lockPeople(db, i.rows.flatMap((r) => r.personId ?? []));
  const { list } = await assess(db, i, i.rows, rules(p));
  await notLocked(db, list);
  clear(list, i.reason);
  const total = summary(list), days = list.map((x) => localParts(x.start).date).sort();
  await db.query("insert into roster_runs (id, organisation_id, source, fingerprint, first_day, last_day, shifts_made, minutes, published, override_reason, created_by) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)", [id, p.organisationId, i.source, fingerprint, days[0], days.at(-1), total.shifts, total.minutes, i.publish, i.reason, p.id]);
  const saved = await store(db, p.organisationId, p.id, list, { publish: i.publish, reason: i.reason, runId: id, templateId: i.templateId });
  await audit("roster.created", { type: "roster_run", id }, { source: i.source, site: i.siteId, ...total, from: days[0], to: days.at(-1), published: i.publish, warningsAccepted: list.filter((x) => x.problems.length).length, ...(i.reason && { reason: i.reason }) });
  if (i.publish) { await tellNew(db, p.organisationId, saved); await tellOpen(db, p.organisationId, i.siteId, total.open); }
  return { id, ...total, published: i.publish };
});
const tellOpen = async (db: PoolClient, org: string, siteId: string, n: number) => { if (n) await notify(db, org, await peopleCovering(db, siteId, ["officer"]), { title: n === 1 ? "There is an open shift you could ask for" : "There are open shifts you could ask for", href: "/field/shifts#open" }); };

/** One shift, or the same open shift several times. */
const create = action(details.extend({ personId: orNone(z.uuid()), date, start: time, end: time, breakMinutes, kind: z.enum(kinds).default("day"), headcount: z.coerce.number().int().min(1).max(50).default(1), draft: z.coerce.boolean().default(false), reason: reasonText, templateId: orNone(z.uuid()) }), async ({ p, db }, i) => {
  manages(p, i.siteId);
  if (i.personId && i.headcount > 1) throw new HttpError(400, "Give each person their own shift, or leave the person empty to make several open shifts", { issues: [{ path: "headcount", message: "Leave the person empty to make several" }] });
  if (i.personId) await lockPeople(db, [i.personId]);
  const { list } = await assess(db, i, Array.from({ length: i.headcount }, (_, n) => ({ ...i, key: String(n) })), rules(p), new Date(0));
  await notLocked(db, list);
  clear(list, i.reason);
  const saved = await store(db, p.organisationId, p.id, list, { publish: !i.draft, reason: i.reason, templateId: i.templateId });
  if (!i.draft) { await tellNew(db, p.organisationId, saved); await tellOpen(db, p.organisationId, i.siteId, saved.filter((s) => !s.personId).length); }
  return { id: saved[0].id };
});

// One shift at a time ----------------------------------------------------------------------------------------------------------------------

export type Shift = { id: string; organisation_id: string; site_id: string; person_id: string | null; starts_at: Date; ends_at: Date; break_minutes: number; overtime: boolean; status: string; role: string; kind: ShiftKind; qualifications: string[]; instructions: string; version: number; published_at: Date | null; run_id: string | null; template_id: string | null };
async function lock(db: PoolClient, p: Principal, id: string, version?: number): Promise<Shift> {
  const s = (await db.query<Shift>("select * from shifts where id = $1 for update", [id])).rows[0];
  if (!s || (s.person_id !== p.id && !p.siteIds.includes(s.site_id))) throw notFoundError("That shift");
  if (version !== undefined && s.version !== version) throw new HttpError(409, "Someone else has changed this shift. Reload the page to see it.", { code: "stale" });
  return s;
}
const stillOpen = (s: Shift) => { if (!["draft", "scheduled"].includes(s.status) && !(s.status === "missed" && s.ends_at > new Date())) throw new HttpError(409, "That shift has started, finished or been cancelled, so it can no longer be changed"); };
/** Checks one person for a shift, and keeps any warning that a manager accepted. */
async function approvePerson({ p, db }: Ctx, s: Shift, personId: string, reason: string, except: string[]): Promise<string[]> {
  await lockPeople(db, [personId]);
  const problems = (await checkPeople(db, [personId], { siteId: s.site_id, start: s.starts_at, end: s.ends_at, breakMinutes: s.break_minutes, qualifications: s.qualifications, except }, rules(p))).get(personId);
  if (!problems) throw notFoundError("That person");
  clear([{ problems, personId, start: s.starts_at } as Planned], reason);
  if (problems.length) await keepExceptions(db, p.organisationId, p.id, reason, problems.map((c) => ({ shift: s.id, person: personId, rule: c.rule, message: c.message })));
  return problems.map((c) => c.message);
}
/** Moves a shift to someone else, or to nobody. Ends the old assignment, opens the new one, and settles anything that hung on the old one. */
async function handOver({ p, db }: Ctx, s: Shift, to: string | null, o: { how?: "removed" | "declined"; reason?: string; keepSwaps?: boolean; told?: Map<string, boolean> } = {}) {
  await db.query("update shift_assignments set status = $2, reason = $3, ended_at = now(), answered_at = case when $2 = 'declined' then now() else answered_at end where shift_id = $1 and status in ('assigned', 'accepted')", [s.id, o.how ?? "removed", o.reason ?? ""]);
  if (to) await db.query("insert into shift_assignments (organisation_id, shift_id, person_id, assigned_by) values ($1, $2, $3, $4)", [p.organisationId, s.id, to, p.id]);
  await db.query("update shifts set person_id = $2, assigned_at = case when $2::uuid is null then null else now() end, status = case when status = 'missed' then 'scheduled' else status end, last_change = '', version = version + 1, updated_by = $3, updated_at = now() where id = $1", [s.id, to, p.id]);
  if (!o.keepSwaps) await db.query("update shift_swap_requests set status = 'withdrawn', decision_note = 'The shift was given to someone else', decided_at = now() where (shift_id = $1 or return_shift_id = $1) and status in ('offered', 'agreed')", [s.id]);
  if (to) {
    const rest = (await db.query("update open_shift_interest set status = case when person_id = $2 then 'chosen' else 'not_chosen' end, decided_by = $3, decided_at = now() where shift_id = $1 and status = 'interested' returning person_id", [s.id, to, p.id])).rows.map((r) => r.person_id as string).filter((x) => x !== to);
    if (s.status !== "draft") await notify(db, p.organisationId, rest, { title: "An open shift you asked for has gone to someone else", href: "/field/shifts#open" });
  }
  if (s.status === "draft") return;
  if (o.told) { for (const x of [s.person_id, to]) if (x && x !== p.id) o.told.set(x, soon(s.starts_at) || o.told.get(x) === true); return; }
  if (s.person_id && s.person_id !== p.id) await notify(db, p.organisationId, [s.person_id], { title: to ? "One of your shifts was given to someone else" : "You have been taken off a shift", href: "/field/shifts", now: soon(s.starts_at) });
  if (to) await notify(db, p.organisationId, [to], { title: "You have a new shift", href: "/field/shifts", now: soon(s.starts_at) });
}
const line = (s: { starts_at: Date; ends_at: Date }) => `${dayText(s.starts_at)}, ${timeText(s.starts_at)} to ${timeText(s.ends_at)}`;

/** Edits, moves, shortens, extends, assigns or unassigns. Only what is sent changes, and the result goes through every check. */
const changeInput = z.object({ id: z.uuid(), version: z.coerce.number().int(), personId: orNone(z.uuid()).optional(), siteId: z.uuid().optional(), date: date.optional(), start: time.optional(), end: time.optional(), breakMinutes: breakMinutes.unwrap().optional(), role: roleText.unwrap().optional(), kind: z.enum(kinds).optional(),
  qualifications: qualifications.unwrap().optional(), instructions: instructions.unwrap().optional(), overtime: z.boolean().optional(), reason: reasonText });
/** `told` collects who has to hear about it, so that one change to many shifts sends each person one message. */
async function alter(ctx: Ctx, i: z.output<typeof changeInput>, told?: Map<string, boolean>) {
  const { p, db, audit } = ctx;
  need(p, "workforce.manage");
  const s = await lock(db, p, i.id, i.version);
  manages(p, s.site_id); stillOpen(s);
  if (i.siteId) manages(p, i.siteId);
  const was = londonShape({ start: s.starts_at, end: s.ends_at }), moved = i.date || i.start || i.end ? span(i.date ?? was.date, i.start ?? was.start, i.end ?? was.end) : { start: s.starts_at, end: s.ends_at };
  const next: Shift = { ...s, site_id: i.siteId ?? s.site_id, starts_at: moved.start, ends_at: moved.end, break_minutes: i.breakMinutes ?? s.break_minutes, role: i.role ?? s.role, kind: i.kind ?? s.kind, qualifications: i.qualifications ?? s.qualifications, instructions: i.instructions ?? s.instructions, overtime: i.overtime ?? s.overtime };
  const person = "personId" in i && i.personId !== undefined ? i.personId : s.person_id;
  const timed = +next.starts_at !== +s.starts_at || +next.ends_at !== +s.ends_at, sited = next.site_id !== s.site_id, handed = person !== s.person_id;
  if (next.break_minutes >= (+next.ends_at - +next.starts_at) / 60_000) throw new HttpError(400, "The break is as long as the shift", { issues: [{ path: "breakMinutes", message: "The break is as long as the shift" }] });
  if (timed || sited || (handed && !person)) await notLocked(db, [{ siteId: s.site_id, start: s.starts_at }, { siteId: next.site_id, start: next.starts_at }]);
  if (timed && next.starts_at < new Date()) throw new HttpError(409, "That time has already passed");
  const keys = ["site_id", "break_minutes", "role", "kind", "instructions", "overtime"] as const, changed: Record<string, unknown> = {};
  for (const k of keys) if (next[k] !== s[k]) changed[k] = { from: s[k], to: next[k] };
  if (next.qualifications.join() !== s.qualifications.join()) changed.qualifications = { from: s.qualifications, to: next.qualifications };
  if (timed) changed.time = { from: line(s), to: line(next) };
  if (handed) changed.person = { from: s.person_id, to: person };
  if (!Object.keys(changed).length) return { id: s.id, version: s.version };
  const accepted = person && (timed || sited || handed || changed.qualifications || changed.break_minutes) ? await approvePerson(ctx, next, person, i.reason, [s.id]) : [];
  // Whoever keeps the shift has to confirm it again if the time or the place is different.
  const same = !handed && s.person_id && s.status !== "draft" && (timed || sited), note = same ? [timed && `Was ${line(s)}`, sited && "The site has changed"].filter(Boolean).join(". ") : "";
  await db.query("update shifts set site_id = $2, starts_at = $3, ends_at = $4, break_minutes = $5, role = $6, kind = $7, qualifications = $8, instructions = $9, overtime = $10, last_change = case when $11 <> '' then $11 else last_change end, version = version + $13, updated_by = $12, updated_at = now() where id = $1",
    [s.id, next.site_id, next.starts_at, next.ends_at, next.break_minutes, next.role, next.kind, next.qualifications, next.instructions, next.overtime, note, p.id, /* handing over counts as the change */ handed ? 0 : 1]);
  if (handed) await handOver(ctx, { ...next, person_id: s.person_id }, person, { told });
  else if (same) { await db.query("update shift_assignments set status = 'assigned', answered_at = null where shift_id = $1 and status = 'accepted'", [s.id]); const near = soon(next.starts_at) || soon(s.starts_at); if (told) told.set(s.person_id!, near || told.get(s.person_id!) === true); else await notify(db, p.organisationId, [s.person_id!], { title: "One of your shifts has changed", href: "/field/shifts", now: near }); }
  await audit("shift.changed", { type: "shift", id: s.id }, { ...changed, ...(accepted.length && { warningsAccepted: accepted, reason: i.reason }) });
  return { id: s.id, version: (await db.query("select version from shifts where id = $1", [s.id])).rows[0].version as number };
}
const change = action(changeInput, (ctx, i) => alter(ctx, i));
/** The same change to many shifts: all of them, or none. Sending it again after a dropped connection changes nothing twice. */
const bulk = action(z.object({ id: z.uuid(), shifts: z.array(z.object({ id: z.uuid(), version: z.coerce.number().int() })).min(1, "Choose at least one shift").max(200, "Change up to 200 shifts at a time"), set: changeInput.pick({ personId: true, start: true, end: true, breakMinutes: true, role: true, instructions: true, overtime: true, kind: true }).partial().refine((x) => Object.values(x).some((v) => v !== undefined), "Choose what to change"), reason: reasonText }), async (ctx, i) => {
  const { p, db, audit } = ctx;
  need(p, "workforce.manage");
  const fingerprint = createHash("sha256").update(JSON.stringify([i.shifts, i.set, i.reason])).digest("hex");
  await db.query("select pg_advisory_xact_lock(hashtext($1))", [i.id]);
  const made = (await db.query("select made_by, fingerprint, shifts from roster_changes where id = $1", [i.id])).rows[0];
  if (made) { if (made.made_by !== p.id || made.fingerprint !== fingerprint) throw new HttpError(409, "That change has already been saved. Start again to make another."); return { changed: made.shifts, repeat: true }; }
  if (new Set(i.shifts.map((x) => x.id)).size !== i.shifts.length) throw new HttpError(400, "The same shift was sent twice");
  const told = new Map<string, boolean>(), rows = (await db.query("select id, starts_at from shifts where id = any($1::uuid[]) order by starts_at, id", [i.shifts.map((x) => x.id)])).rows as { id: string; starts_at: Date }[];
  if (rows.length !== i.shifts.length) throw notFoundError("One of those shifts");
  if (i.set.personId) await lockPeople(db, [i.set.personId]);
  const waiting: Conflict[] = [];
  for (const r of rows) {
    // Every shift is tried before a reason is asked for, so the manager sees all the warnings at once.
    await db.query("savepoint one");
    try { await alter(ctx, { ...i.set, id: r.id, version: i.shifts.find((x) => x.id === r.id)!.version, reason: i.reason }, told); }
    catch (e) {
      if (!(e instanceof HttpError)) throw e;
      if (e.extra.code !== "warnings") throw new HttpError(e.status, `${dayText(r.starts_at)}: ${e.message} Nothing was changed.`, e.extra);
      await db.query("rollback to savepoint one"); waiting.push(...(e.extra.conflicts ?? []));
    }
  }
  if (waiting.length) throw new HttpError(409, "Some of these shifts have a warning. Nothing has been changed yet. Give a reason to go ahead.", { code: "warnings", conflicts: [...new Map(waiting.map((c) => [c.rule + c.message, c])).values()].slice(0, 20), issues: [{ path: "reason", message: "Say why this is all right to go ahead" }] });
  for (const near of [false, true]) await notify(db, p.organisationId, [...told].filter(([, n]) => n === near).map(([id]) => id), { title: rows.length > 1 ? "Some of your shifts have changed" : "One of your shifts has changed", href: "/field/shifts", now: near });
  await db.query("insert into roster_changes (id, organisation_id, fingerprint, shifts, made_by) values ($1, $2, $3, $4, $5)", [i.id, p.organisationId, fingerprint, rows.length, p.id]);
  await audit("roster.changed", { type: "roster_change", id: i.id }, { shifts: rows.length, set: Object.keys(i.set), ...(i.reason && { reason: i.reason }) });
  return { changed: rows.length };
});
/** What the rules say about one shift before anyone saves it, and a few facts worth knowing. Saves nothing. */
const look = action(z.object({ id: orNone(z.uuid()), siteId: z.uuid(), personId: z.uuid(), date, start: time, end: time, breakMinutes, qualifications }), async ({ p, db }, i) => {
  manages(p, i.siteId);
  const at = span(i.date, i.start, i.end), r = rules(p), facts = (await loadFacts(db, [i.personId], at.start, at.end, r)).get(i.personId), site = (await loadSites(db, [i.siteId])).get(i.siteId);
  if (!facts || !site || !(p.role === "administrator" || facts.siteIds.some((s) => p.siteIds.includes(s)) || i.personId === p.id)) throw notFoundError("That person");
  const shift = { ...at, breakMinutes: i.breakMinutes }, problems = judge({ siteId: i.siteId, ...shift, qualifications: i.qualifications, except: i.id ? [i.id] : [] }, facts, site, r);
  const monday = fromLondon(mondayOf(i.date), "00:00"), next = fromLondon(addDays(mondayOf(i.date), 7), "00:00"), week = facts.others.filter((o) => o.id !== i.id && o.start >= monday && o.start < next).reduce((n, o) => n + paidMinutes(o), 0) + paidMinutes(shift);
  const contract = (await db.query("select contract_hours from people where id = $1", [i.personId])).rows[0]?.contract_hours, notes = [`This would make ${hoursText(week)} in the week of ${dateText(mondayOf(i.date))}${contract ? `. Their contract is ${Number(contract)} hours` : ""}.`];
  if (r.compliance) for (const x of facts.items) if (["licence", "right-to-work"].includes(x.kind) && x.status === "valid" && x.expires && x.expires >= i.date && x.expires <= addDays(i.date, 30)) notes.push(`${x.kind === "licence" ? x.title : "Right to work"} runs out on ${dateText(x.expires)}.`);
  return { problems, notes };
});
/** Two people trade shifts in one step, so neither is ever checked against the shift they are giving up. */
const exchange = action(z.object({ a: z.object({ id: z.uuid(), version: z.coerce.number().int() }), b: z.object({ id: z.uuid(), version: z.coerce.number().int() }), reason: reasonText }), async (ctx, i) => {
  const { p, db, audit } = ctx;
  need(p, "workforce.manage");
  if (i.a.id === i.b.id) throw new HttpError(400, "Choose two different shifts");
  // Always locked in the same order, so two managers swapping at once cannot block each other.
  const pair = [i.a, i.b].sort((x, y) => x.id.localeCompare(y.id)), one = await lock(db, p, pair[0].id, pair[0].version), two = await lock(db, p, pair[1].id, pair[1].version), both = [one.id, two.id];
  for (const s of [one, two]) { manages(p, s.site_id); stillOpen(s); if (s.starts_at <= new Date()) throw new HttpError(409, "One of those shifts has already started"); }
  if (!one.person_id || !two.person_id || one.person_id === two.person_id) throw new HttpError(409, "Both shifts need someone on them, and not the same person");
  await lockPeople(db, [one.person_id, two.person_id]);
  const found = [...(await checkPeople(db, [two.person_id], candidate(one, both), rules(p))).get(two.person_id)!.map((c) => ({ c, s: one, person: two.person_id! })), ...(await checkPeople(db, [one.person_id], candidate(two, both), rules(p))).get(one.person_id)!.map((c) => ({ c, s: two, person: one.person_id! }))];
  clear([{ problems: found.map((x) => x.c), start: one.starts_at } as Planned], i.reason);
  if (found.length) await keepExceptions(db, p.organisationId, p.id, i.reason, found.map((x) => ({ shift: x.s.id, person: x.person, rule: x.c.rule, message: x.c.message })));
  await handOver(ctx, one, two.person_id, { reason: "Swapped by a manager" }); await handOver(ctx, two, one.person_id, { reason: "Swapped by a manager" });
  for (const s of [one, two]) await audit("shift.swapped", { type: "shift", id: s.id }, { from: s.person_id, to: s === one ? two.person_id : one.person_id, ...(found.length && { warningsAccepted: found.map((x) => x.c.message), reason: i.reason }) });
});
/** Green: can work. Amber: can work, but something needs a look soon. Red: cannot be assigned. Blue: can work under conditions. */
type Fit = { level: "good" | "warn" | "stop" | "cond"; why: string };
const fitOf = (list: readonly Conflict[], notes: readonly Note[] = []): Fit => ({ level: list.some((c) => c.blocking) ? "stop" : list.length || notes.some((n) => n.tone === "amber") ? "warn" : notes.length ? "cond" : "good", why: [...[...list].sort((a, b) => Number(b.blocking) - Number(a.blocking)).map((c) => c.message), ...notes.map((n) => n.message)].join(" ") });
/** What someone could work this week, or who could work one shift. Colours the rota while something is being dragged. Saves nothing. */
const fits = action(z.object({ personId: orNone(z.uuid()), shiftId: orNone(z.uuid()), from: date, to: date }).refine((x) => Boolean(x.personId) !== Boolean(x.shiftId), "Choose a person or a shift").refine((x) => x.to >= x.from && Date.parse(x.to) - Date.parse(x.from) <= 42 * 86_400_000, "Look at up to six weeks"), async ({ p, db }, i) => {
  need(p, "workforce.manage");
  const r = rules(p), reach = "active and ($1 or id = $2 or site_ids && $3::uuid[])", who = [p.role === "administrator", p.id, p.siteIds];
  if (i.shiftId) {
    const s = await lock(db, p, i.shiftId); manages(p, s.site_id);
    const found = await checkPeopleNoted(db, (await db.query(`select id from people where ${reach}`, who)).rows.map((x) => x.id), candidate(s), r);
    return { fits: Object.fromEntries([...found].map(([id, x]) => [id, fitOf(x.conflicts, x.notes)])) };
  }
  if (!(await db.query(`select 1 from people where ${reach} and id = $4`, [...who, i.personId])).rowCount) throw notFoundError("That person");
  const list = (await db.query<Shift>("select * from shifts where site_id = any($1::uuid[]) and status in ('draft', 'scheduled') and starts_at >= $2 and starts_at < $3 and ends_at > now() limit 1000", [p.siteIds, fromLondon(i.from, "00:00"), fromLondon(addDays(i.to, 1), "00:00")])).rows;
  if (!list.length) return { fits: {} };
  const facts = (await loadFacts(db, [i.personId!], new Date(Math.min(...list.map((s) => +s.starts_at))), new Date(Math.max(...list.map((s) => +s.ends_at))), r)).get(i.personId!)!, sites = await loadSites(db, [...new Set(list.map((s) => s.site_id))]);
  return { fits: Object.fromEntries(list.map((s) => [s.id, fitOf(judge(candidate(s), facts, sites.get(s.site_id)!, r), notesFor(facts, s.site_id, sites.get(s.site_id)!, localParts(s.starts_at).date, r))])) };
});
/** Settles a rota up to a day. A supervisor can lock further ahead. Only an administrator can open it again. */
const lockRota = action(z.object({ siteId: orNone(z.uuid()), to: orNone(date) }), async ({ p, db, audit }, i) => {
  need(p, "workforce.manage");
  if (i.siteId) manages(p, i.siteId);
  const ids = i.siteId ? [i.siteId] : p.siteIds, sites = (await db.query("select id, name, to_char(rota_locked_to, 'YYYY-MM-DD') as was from sites where id = any($1::uuid[]) order by id for update", [ids])).rows as { id: string; name: string; was: string | null }[];
  if (sites.some((s) => s.was && (!i.to || i.to < s.was)) && !p.can("admin.manage")) throw refuse("Only an administrator can unlock a rota");
  if (i.to) {
    if (i.to > addDays(localParts(new Date()).date, 366)) throw new HttpError(400, "Lock up to a year ahead");
    const left = (await db.query("select count(*)::int as n from shifts where site_id = any($1::uuid[]) and status = 'draft' and starts_at < $2 and starts_at > now()", [ids, fromLondon(addDays(i.to, 1), "00:00")])).rows[0].n as number;
    if (left) throw new HttpError(409, `${plural(left, "draft")} in those dates ${left === 1 ? "has" : "have"} not been published. Publish or cancel ${left === 1 ? "it" : "them"} first.`);
  }
  await db.query("update sites set rota_locked_to = $2 where id = any($1::uuid[])", [ids, i.to]);
  for (const s of sites) if (s.was !== i.to) await audit(i.to && (!s.was || i.to > s.was) ? "roster.locked" : "roster.unlocked", { type: "site", id: s.id }, { from: s.was, to: i.to });
  return { sites: sites.length };
});
export const rotaLocks = (p: Principal) => inTenant(p, async ({ db }) => { need(p, "workforce.manage"); return (await db.query("select id, name, to_char(rota_locked_to, 'YYYY-MM-DD') as day from sites where id = any($1::uuid[]) and rota_locked_to is not null order by name", [p.siteIds])).rows as { id: string; name: string; day: string }[]; });
/** Gives a shift to someone else, from the cover page or an open shift. */
const cover = action(z.object({ id: z.uuid(), personId: z.uuid(), reason: reasonText }), async (ctx, i) => {
  const { p, db, audit } = ctx;
  need(p, "workforce.manage");
  const s = await lock(db, p, i.id);
  manages(p, s.site_id); stillOpen(s);
  if (s.ends_at <= new Date()) throw new HttpError(409, "That shift has already ended");
  if (s.person_id === i.personId) throw new HttpError(400, "Choose someone else");
  const accepted = await approvePerson(ctx, s, i.personId, i.reason, [s.id]);
  await handOver(ctx, s, i.personId);
  await audit("shift.covered", { type: "shift", id: s.id }, { from: s.person_id, to: i.personId, ...(accepted.length && { warningsAccepted: accepted, reason: i.reason }) });
  return { id: s.id };
});
/** Two shifts from one. The second part is open unless someone is named. */
const split = action(z.object({ id: z.uuid(), version: z.coerce.number().int(), at: time, personId: orNone(z.uuid()), reason: reasonText }), async (ctx, i) => {
  const { p, db, audit } = ctx;
  need(p, "workforce.manage");
  const s = await lock(db, p, i.id, i.version);
  manages(p, s.site_id); stillOpen(s);
  if (s.starts_at < new Date()) throw new HttpError(409, "That shift should already have started, so it cannot be split");
  const day = localParts(s.starts_at).date, today = fromLondon(day, i.at), at = today > s.starts_at ? today : fromLondon(addDays(day, 1), i.at);
  if (+at - +s.starts_at < 900_000 || +s.ends_at - +at < 900_000) throw new HttpError(400, `Choose a time between ${timeText(s.starts_at)} and ${timeText(s.ends_at)}, at least 15 minutes from each end`, { issues: [{ path: "at", message: "Choose a time inside the shift" }] });
  await notLocked(db, [{ siteId: s.site_id, start: s.starts_at }]);
  // The unpaid break stays with the longer part.
  const long = +at - +s.starts_at >= +s.ends_at - +at, second: Planned = { key: "2", siteId: s.site_id, personId: i.personId, start: at, end: s.ends_at, breakMinutes: long ? 0 : s.break_minutes, kind: s.kind, role: s.role, qualifications: s.qualifications, instructions: s.instructions, overtime: s.overtime, problems: [] };
  await db.query("update shifts set ends_at = $2, break_minutes = $3, last_change = $4, version = version + 1, updated_by = $5, updated_at = now() where id = $1", [s.id, at, long ? s.break_minutes : 0, s.person_id && s.status !== "draft" ? `Was ${line(s)}` : "", p.id]);
  if (i.personId) { await lockPeople(db, [i.personId]); second.problems = (await checkPeople(db, [i.personId], second, rules(p))).get(i.personId) ?? []; clear([second], i.reason); }
  const [made] = await store(db, p.organisationId, p.id, [second], { publish: s.status !== "draft", reason: i.reason, runId: s.run_id ?? undefined, templateId: s.template_id, note: () => ({ splitFrom: s.id }) });
  if (s.person_id && s.status !== "draft") { await db.query("update shift_assignments set status = 'assigned', answered_at = null where shift_id = $1 and status = 'accepted'", [s.id]); await notify(db, p.organisationId, [s.person_id], { title: "One of your shifts has changed", href: "/field/shifts", now: soon(s.starts_at) }); }
  if (s.status !== "draft") { await tellNew(db, p.organisationId, [made]); if (!i.personId) await tellOpen(db, p.organisationId, s.site_id, 1); }
  await audit("shift.split", { type: "shift", id: s.id }, { at, second: made.id });
  return { id: made.id };
});
const cancel = action(z.object({ ids: z.array(z.uuid()).min(1).max(500), reason: z.string().trim().min(3, "Say why. The people on the shift will see it.").max(300) }), async ({ p, db, audit }, i) => {
  need(p, "workforce.manage");
  const rows = (await db.query<Shift>("select * from shifts where id = any($1::uuid[]) and site_id = any($2::uuid[]) order by id for update", [i.ids, p.siteIds])).rows;
  if (rows.length !== new Set(i.ids).size) throw notFoundError("One of those shifts");
  if (rows.some((s) => !["draft", "scheduled"].includes(s.status))) throw new HttpError(409, "Only shifts that have not started can be cancelled");
  await notLocked(db, rows.map((s) => ({ siteId: s.site_id, start: s.starts_at })));
  await db.query("update shifts set status = 'cancelled', cancel_reason = $2, version = version + 1, updated_by = $3, updated_at = now() where id = any($1::uuid[])", [i.ids, i.reason, p.id]);
  await db.query("update shift_assignments set status = 'removed', reason = 'Shift cancelled', ended_at = now() where shift_id = any($1::uuid[]) and status in ('assigned', 'accepted')", [i.ids]);
  await db.query("update shift_swap_requests set status = 'withdrawn', decision_note = 'The shift was cancelled', decided_at = now() where (shift_id = any($1::uuid[]) or return_shift_id = any($1::uuid[])) and status in ('offered', 'agreed')", [i.ids]);
  for (const s of rows) await audit("shift.cancelled", { type: "shift", id: s.id }, { reason: i.reason });
  const seen = rows.filter((s) => s.status !== "draft" && s.person_id);
  for (const near of [false, true]) await notify(db, p.organisationId, seen.filter((s) => soon(s.starts_at) === near).map((s) => s.person_id!), { title: "One of your shifts was cancelled", href: "/field/shifts", now: near });
  const asked = (await db.query("update open_shift_interest set status = 'not_chosen', decided_by = $2, decided_at = now() where shift_id = any($1::uuid[]) and status = 'interested' returning person_id", [i.ids, p.id])).rows.map((r) => r.person_id as string);
  await notify(db, p.organisationId, asked, { title: "An open shift you asked for was cancelled", href: "/field/shifts#open" });
  return { cancelled: rows.length };
});
/** Shows drafts to the people on them. Every one is checked again, because papers and leave change while a rota is being drafted. */
const publish = action(z.object({ ids: z.array(z.uuid()).max(MAX_ROWS).optional(), siteId: orNone(z.uuid()), from: date, to: date, reason: reasonText }), async ({ p, db, audit }, i) => {
  need(p, "workforce.manage");
  if (i.siteId) manages(p, i.siteId);
  const rows = (await db.query<Shift>("select * from shifts where status = 'draft' and site_id = any($1::uuid[]) and starts_at >= $2 and starts_at < $3 and ($4::uuid is null or site_id = $4) and ($5::uuid[] is null or id = any($5)) order by starts_at, id limit $6 for update", [p.siteIds, fromLondon(i.from, "00:00"), fromLondon(addDays(i.to, 1), "00:00"), i.siteId, i.ids ?? null, MAX_ROWS])).rows;
  if (!rows.length) throw new HttpError(409, "There are no drafts to publish in those dates");
  const held = rows.filter((s) => s.person_id), r = rules(p), now = new Date();
  await lockPeople(db, held.map((s) => s.person_id!));
  const facts = await loadFacts(db, held.map((s) => s.person_id!), rows[0].starts_at, new Date(Math.max(...rows.map((s) => +s.ends_at))), r), sites = await loadSites(db, [...new Set(rows.map((s) => s.site_id))]);
  const known = new Set((await db.query("select shift_id, person_id, rule from shift_exceptions where shift_id = any($1::uuid[])", [rows.map((s) => s.id)])).rows.map((x) => `${x.shift_id} ${x.person_id} ${x.rule}`));
  const stay: { id: string; when: string; why: string }[] = [], fresh: { shift: string; person: string; rule: string; message: string }[] = [], go: Shift[] = [];
  for (const s of rows) {
    const found = s.person_id ? judge({ siteId: s.site_id, start: s.starts_at, end: s.ends_at, breakMinutes: s.break_minutes, qualifications: s.qualifications, except: [s.id] }, facts.get(s.person_id)!, sites.get(s.site_id)!, r) : [];
    if (s.starts_at < now) found.push({ rule: "past", message: "That time has already passed.", blocking: true });
    const bad = found.filter((c) => c.blocking);
    if (bad.length) { stay.push({ id: s.id, when: line(s), why: `${facts.get(s.person_id ?? "")?.name ?? "Open shift"}: ${bad.map((c) => c.message).join(" ")}` }); continue; }
    fresh.push(...found.filter((c) => !known.has(`${s.id} ${s.person_id} ${c.rule}`)).map((c) => ({ shift: s.id, person: s.person_id!, rule: c.rule, message: c.message })));
    go.push(s);
  }
  if (fresh.length && i.reason.length < 5) throw new HttpError(409, `${plural(new Set(fresh.map((x) => x.shift)).size, "shift")} now ${new Set(fresh.map((x) => x.shift)).size === 1 ? "has" : "have"} a warning that nobody has accepted, such as: ${fresh[0].message} Give a reason to go ahead.`, { code: "warnings", issues: [{ path: "reason", message: "Say why this is all right to go ahead" }] });
  if (fresh.length) await keepExceptions(db, p.organisationId, p.id, i.reason, fresh);
  await db.query("update shifts set status = 'scheduled', published_at = now(), assigned_at = case when person_id is not null then now() end, version = version + 1, updated_by = $2, updated_at = now() where id = any($1::uuid[])", [go.map((s) => s.id), p.id]);
  await db.query("insert into audit_events (organisation_id, actor_id, action, target_type, target_id) select $1, $2, 'shift.published', 'shift', x from unnest($3::uuid[]) x", [p.organisationId, p.id, go.map((s) => s.id)]);
  await audit("roster.published", undefined, { shifts: go.length, held: stay.length, from: i.from, to: i.to, ...(fresh.length && { warningsAccepted: fresh.length, reason: i.reason }) });
  await tellNew(db, p.organisationId, go.map((s) => ({ id: s.id, personId: s.person_id, start: s.starts_at })));
  for (const site of new Set(go.filter((s) => !s.person_id).map((s) => s.site_id))) await tellOpen(db, p.organisationId, site, go.filter((s) => !s.person_id && s.site_id === site).length);
  return { published: go.length, held: stay };
});

// What officers do -------------------------------------------------------------------------------------------------------------------------

const answer = action(z.object({ id: z.uuid(), accept: z.boolean(), reason: reasonText }), async (ctx, i) => {
  const { p, db, audit } = ctx, s = await lock(db, p, i.id);
  if (s.person_id !== p.id) throw refuse("Only the person on the shift can answer for it");
  if (s.status !== "scheduled" || s.starts_at <= new Date()) throw new HttpError(409, "It is too late to answer for that shift. Speak to your supervisor.");
  const live = (await db.query("select status from shift_assignments where shift_id = $1 and status in ('assigned', 'accepted') for update", [i.id])).rows[0];
  if (i.accept) {
    if (live?.status === "accepted") return;
    if (live) await db.query("update shift_assignments set status = 'accepted', answered_at = now() where shift_id = $1 and status = 'assigned'", [i.id]);
    else await db.query("insert into shift_assignments (organisation_id, shift_id, person_id, status, answered_at) values ($1, $2, $3, 'accepted', now())", [p.organisationId, i.id, p.id]);
    await db.query("update shifts set last_change = '' where id = $1", [i.id]);
    return audit("shift.accepted", { type: "shift", id: i.id });
  }
  if (live?.status === "accepted") throw new HttpError(409, "You have already confirmed this shift. Offer it to a colleague, or speak to your supervisor.");
  if (i.reason.length < 3) throw new HttpError(400, "Say why, so that your supervisor can plan", { issues: [{ path: "reason", message: "Say why, so that your supervisor can plan" }] });
  await handOver(ctx, s, null, { how: "declined", reason: i.reason });
  await audit("shift.declined", { type: "shift", id: i.id }, { reason: i.reason });
  await notify(db, p.organisationId, await peopleCovering(db, s.site_id, ["supervisor"]), { title: "Someone cannot work a shift, and it needs cover", href: `/office/shifts/${s.id}`, urgent: s.starts_at.getTime() - Date.now() < 86_400_000 });
});
async function openShift(db: PoolClient, p: Principal, id: string) {
  const s = await lock(db, p, id);
  if (s.person_id || s.status !== "scheduled" || s.starts_at <= new Date()) throw new HttpError(409, "That shift is no longer open");
  return s;
}
const candidate = (s: Shift, except: string[] = [s.id]) => ({ siteId: s.site_id, start: s.starts_at, end: s.ends_at, breakMinutes: s.break_minutes, qualifications: s.qualifications, except });
const stops = (list: Conflict[] | undefined) => (list ?? []).filter((c) => c.blocking).map((c) => c.message).join(" ");
const interest = action(z.object({ id: z.uuid(), want: z.boolean(), note: z.string().trim().max(300).default("") }), async ({ p, db, audit }, i) => {
  const s = await openShift(db, p, i.id);
  if (i.want) {
    if (!p.seesOpen) throw refuse("Your company gives out open shifts itself. Speak to your supervisor.");
    const why = stops((await checkPeople(db, [p.id], candidate(s), rules(p))).get(p.id));
    if (why) throw new HttpError(409, `You cannot work this shift. ${why}`);
  }
  await db.query("insert into open_shift_interest (organisation_id, shift_id, person_id, note, status) values ($1, $2, $3, $4, $5) on conflict (shift_id, person_id) do update set note = $4, status = $5", [p.organisationId, i.id, p.id, i.note, i.want ? "interested" : "withdrawn"]);
  await audit(i.want ? "shift.interest" : "shift.interest_withdrawn", { type: "shift", id: i.id });
  if (i.want) await notify(db, p.organisationId, await peopleCovering(db, s.site_id, ["supervisor"]), { title: "Someone has asked for an open shift", href: "/office/shifts/open" });
});

const swapFor = async (db: PoolClient, id: string) => { const w = (await db.query("select * from shift_swap_requests where id = $1 for update", [id])).rows[0]; if (!w) throw notFoundError("That request"); return w as { id: string; shift_id: string; from_person: string; to_person: string | null; return_shift_id: string | null; status: string }; };
const offer = action(z.object({ shiftId: z.uuid(), toPerson: orNone(z.uuid()), reason: reasonText }), async ({ p, db, audit }, i) => {
  const s = await lock(db, p, i.shiftId);
  if (s.person_id !== p.id) throw refuse("You can only offer your own shifts");
  if (!p.maySwap) throw refuse("Speak to your supervisor about changing this shift.");
  if (s.status !== "scheduled" || s.starts_at <= new Date()) throw new HttpError(409, "That shift can no longer be swapped");
  if (i.toPerson === p.id) throw new HttpError(400, "Choose a colleague");
  const around = (await db.query("select id from people where active and may_swap and role = 'officer' and id <> $1 and $2 = any(site_ids)", [p.id, s.site_id])).rows.map((r) => r.id as string);
  if (i.toPerson && !around.includes(i.toPerson)) throw new HttpError(400, "They do not cover that site");
  const { rows } = await db.query("insert into shift_swap_requests (organisation_id, shift_id, from_person, to_person, reason) values ($1, $2, $3, $4, $5) on conflict do nothing returning id", [p.organisationId, s.id, p.id, i.toPerson, i.reason]);
  if (!rows[0]) throw new HttpError(409, "You have already offered this shift");
  await audit("swap.offered", { type: "shift", id: s.id }, { to: i.toPerson, reason: i.reason });
  const able = await checkPeople(db, i.toPerson ? [i.toPerson] : around, candidate(s), rules(p));
  await notify(db, p.organisationId, [...able].filter(([id, list]) => id === i.toPerson || !stops(list)).map(([id]) => id), { title: "A colleague is offering a shift", href: "/field/shifts#swaps", now: soon(s.starts_at) });
  return { id: rows[0].id };
});
const take = action(z.object({ id: z.uuid(), returnShiftId: orNone(z.uuid()) }), async ({ p, db, audit }, i) => {
  const w = await swapFor(db, i.id), s = await lock(db, p, w.shift_id);
  if (w.from_person === p.id) throw refuse("This is your own offer");
  if (!p.maySwap) throw refuse("Speak to your supervisor about taking this shift.");
  if (w.status !== "offered" || (w.to_person && w.to_person !== p.id)) throw new HttpError(409, "That offer has gone");
  if (s.status !== "scheduled" || s.starts_at <= new Date()) throw new HttpError(409, "That shift has already started");
  let back: Shift | null = null;
  if (i.returnShiftId) { back = await lock(db, p, i.returnShiftId); if (back.person_id !== p.id || back.status !== "scheduled" || back.starts_at <= new Date()) throw new HttpError(400, "Choose one of your own shifts that has not started"); }
  const both = [s.id, ...(back ? [back.id] : [])], why = stops((await checkPeople(db, [p.id], candidate(s, both), rules(p))).get(p.id));
  if (why) throw new HttpError(409, `You cannot work this shift. ${why}`);
  if (back) { const theirs = stops((await checkPeople(db, [w.from_person], candidate(back, both), rules(p))).get(w.from_person)); if (theirs) throw new HttpError(409, "Your colleague cannot work the shift you chose. Try another, or take theirs without a swap."); }
  await db.query("update shift_swap_requests set to_person = $2, return_shift_id = $3, status = 'agreed' where id = $1", [w.id, p.id, back?.id ?? null]);
  await audit("swap.agreed", { type: "shift", id: s.id }, { swap: w.id, inReturn: back?.id ?? null });
  await notify(db, p.organisationId, await peopleCovering(db, s.site_id, ["supervisor"]), { title: "A shift swap needs a decision", href: "/office/shifts/open", now: soon(s.starts_at) });
});
const withdraw = action(z.object({ id: z.uuid() }), async ({ p, db, audit }, { id }) => {
  const w = await swapFor(db, id);
  if (w.from_person !== p.id && w.to_person !== p.id) throw notFoundError("That request");
  if (!["offered", "agreed"].includes(w.status)) throw new HttpError(409, "That request has already been settled");
  // The colleague pulling out, or saying no to an offer made to them, puts it back on offer to everyone.
  const own = w.from_person === p.id;
  await db.query("update shift_swap_requests set status = $2, to_person = case when $3 then to_person end, return_shift_id = null, decided_at = case when $3 then now() end where id = $1", [id, own ? "withdrawn" : "offered", own]);
  await audit(own ? "swap.withdrawn" : "swap.turned_down", { type: "shift", id: w.shift_id }, { swap: id });
  const other = own ? w.to_person : w.from_person;
  if (other) await notify(db, p.organisationId, [other], { title: own ? "A shift offer was withdrawn" : "A colleague cannot take your shift", href: "/field/shifts#swaps" });
});
const decide = action(z.object({ id: z.uuid(), approve: z.boolean(), reason: reasonText }), async (ctx, i) => {
  const { p, db, audit } = ctx;
  need(p, "workforce.manage");
  const w = await swapFor(db, i.id), s = await lock(db, p, w.shift_id);
  manages(p, s.site_id);
  if ([w.from_person, w.to_person].includes(p.id)) throw refuse("Someone else has to decide your own swap");
  if (i.approve ? w.status !== "agreed" : !["offered", "agreed"].includes(w.status)) throw new HttpError(409, w.status === "offered" ? "Nobody has agreed to take it yet" : "That request has already been settled");
  if (!i.approve && i.reason.length < 3) throw new HttpError(400, "Say why, so that they know", { issues: [{ path: "reason", message: "Say why, so that they know" }] });
  if (i.approve) {
    const back = w.return_shift_id ? await lock(db, p, w.return_shift_id) : null, both = [s.id, ...(back ? [back.id] : [])];
    if (back) manages(p, back.site_id);
    for (const x of [s, ...(back ? [back] : [])]) { stillOpen(x); if (x.starts_at <= new Date()) throw new HttpError(409, "One of those shifts has already started"); }
    if (s.person_id !== w.from_person || (back && back.person_id !== w.to_person)) throw new HttpError(409, "One of those shifts has since been given to someone else");
    await lockPeople(db, [w.from_person, w.to_person!]);
    const accepted = [...(await approvePerson(ctx, s, w.to_person!, i.reason, both)), ...(back ? await approvePerson(ctx, back, w.from_person, i.reason, both) : [])];
    await handOver(ctx, s, w.to_person, { keepSwaps: true, reason: "Swapped" });
    if (back) await handOver(ctx, back, w.from_person, { keepSwaps: true, reason: "Swapped" });
    for (const x of both) await audit("shift.swapped", { type: "shift", id: x }, { swap: w.id, between: [w.from_person, w.to_person], ...(accepted.length && { warningsAccepted: accepted, reason: i.reason }) });
  }
  await db.query("update shift_swap_requests set status = $2, decided_by = $3, decision_note = $4, decided_at = now() where id = $1", [w.id, i.approve ? "approved" : "refused", p.id, i.reason]);
  if (!i.approve) { await audit("swap.refused", { type: "shift", id: s.id }, { swap: w.id, reason: i.reason }); await notify(db, p.organisationId, [w.from_person, ...(w.to_person ? [w.to_person] : [])], { title: "A shift swap was not agreed", href: "/field/shifts#swaps", now: soon(s.starts_at) }); }
});

// Patterns, templates, coverage and rotas that keep themselves going -------------------------------------------------------------------------

const slot = z.object({ start: time, end: time, breakMinutes, kind: z.enum(kinds) });
const savePattern = action(z.object({ name: z.string().trim().min(2, "Give it a name").max(80), days: z.array(slot.nullable()).min(1).max(MAX_CYCLE, `A pattern has up to ${MAX_CYCLE} days`).refine((d) => d.some(Boolean), "A pattern needs at least one working day") }), async ({ p, db, audit }, i) => {
  need(p, "workforce.manage");
  const id = (await db.query("insert into roster_patterns (organisation_id, name, cycle_days, created_by) values ($1, $2, $3, $4) returning id", [p.organisationId, i.name, i.days.length, p.id])).rows[0].id;
  await db.query("insert into roster_pattern_days (organisation_id, pattern_id, day, kind, starts, ends, break_minutes) select $1, $2, r.day, r.kind, r.starts, r.ends, r.pause from jsonb_to_recordset($3::jsonb) as r (day integer, kind text, starts time, ends time, pause integer)", [p.organisationId, id, JSON.stringify(i.days.flatMap((d, day) => (d ? [{ day, kind: d.kind, starts: d.start, ends: d.end, pause: d.breakMinutes }] : [])))]);
  await audit("roster.pattern_saved", { type: "roster_pattern", id }, { name: i.name, days: i.days.length });
  return { id };
});
const onOff = (table: "roster_patterns" | "shift_templates", name: string, what: string) => action(z.object({ id: z.uuid(), active: z.boolean() }), async ({ p, db, audit }, i) => {
  need(p, "workforce.manage");
  if (!(await db.query(`update ${table} set active = $2 where id = $1`, [i.id, i.active])).rowCount) throw notFoundError(`That ${what}`);
  await audit(`roster.${name}_${i.active ? "reactivated" : "retired"}`, { type: name, id: i.id });
});
const saveTemplate = action(z.object({ id: orNone(z.uuid()), version: z.coerce.number().int().optional(), name: z.string().trim().min(2, "Give it a name").max(80), kind: z.enum(kinds), start: time, end: time, breakMinutes, role: roleText, qualifications, instructions, siteId: orNone(z.uuid()), headcount: z.coerce.number().int().min(1).max(50).default(1), patternId: orNone(z.uuid()) }), async ({ p, db, audit }, i) => {
  need(p, "workforce.manage");
  if (i.siteId) manages(p, i.siteId);
  const values = [i.name, i.kind, i.start, i.end, i.breakMinutes, i.role, i.qualifications, i.instructions, i.siteId, i.headcount, i.patternId];
  const { rows } = i.id
    ? await db.query("update shift_templates set name = $1, kind = $2, starts = $3, ends = $4, break_minutes = $5, role = $6, qualifications = $7, instructions = $8, site_id = $9, headcount = $10, pattern_id = $11, version = version + 1, updated_at = now() where id = $12 and version = $13 returning id", [...values, i.id, i.version ?? 0])
    : await db.query("insert into shift_templates (name, kind, starts, ends, break_minutes, role, qualifications, instructions, site_id, headcount, pattern_id, organisation_id, created_by) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) returning id", [...values, p.organisationId, p.id]);
  if (!rows[0]) throw new HttpError(409, "Someone else has changed this template. Reload the page to see it.", { code: "stale" });
  await audit("roster.template_saved", { type: "shift_template", id: rows[0].id }, { name: i.name });
  return { id: rows[0].id };
});
const saveNeed = action(z.object({ id: orNone(z.uuid()), siteId: z.uuid("Choose a site"), contractId: orNone(z.uuid()), label: z.string().trim().max(80).default(""), role: roleText, days: z.array(z.coerce.number().int().min(1).max(7)).min(1, "Choose at least one day").max(7), from: time, to: time, headcount: z.coerce.number().int().min(1, "At least one").max(100), startsOn: date, endsOn: orNone(date) }).refine((x) => !x.endsOn || x.endsOn >= x.startsOn, { path: ["endsOn"], message: "The last day is before the first" }), async ({ p, db, audit }, i) => {
  manages(p, i.siteId);
  if (i.contractId && !(await db.query("select 1 from items where id = $1 and kind = 'contract' and site_id = $2", [i.contractId, i.siteId])).rowCount) throw new HttpError(400, "That contract is for a different site", { issues: [{ path: "contractId", message: "That contract is for a different site" }] });
  const values = [i.siteId, i.contractId, i.label, i.role, [...new Set(i.days)].sort(), i.from, i.to, i.headcount, i.startsOn, i.endsOn];
  const { rows } = i.id
    ? await db.query("update coverage_requirements set site_id = $1, contract_id = $2, label = $3, role = $4, days = $5, starts = $6, ends = $7, headcount = $8, starts_on = $9, ends_on = $10 where id = $11 and site_id = any($12::uuid[]) returning id", [...values, i.id, p.siteIds])
    : await db.query("insert into coverage_requirements (site_id, contract_id, label, role, days, starts, ends, headcount, starts_on, ends_on, organisation_id, created_by) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) returning id", [...values, p.organisationId, p.id]);
  if (!rows[0]) throw notFoundError("That requirement");
  await audit("coverage.saved", { type: "coverage", id: rows[0].id }, { site: i.siteId, headcount: i.headcount, days: i.days, from: i.from, to: i.to });
  return { id: rows[0].id };
});
const stopNeed = action(z.object({ id: z.uuid() }), async ({ p, db, audit }, { id }) => {
  need(p, "workforce.manage");
  if (!(await db.query("update coverage_requirements set active = false where id = $1 and site_id = any($2::uuid[])", [id, p.siteIds])).rowCount) throw notFoundError("That requirement");
  await audit("coverage.stopped", { type: "coverage", id });
});

async function cycleOf(db: PoolClient, id: string): Promise<(Slot | null)[] | null> {
  const n = (await db.query("select cycle_days from roster_patterns where id = $1", [id])).rows[0]?.cycle_days as number | undefined;
  if (!n) return null;
  const days: (Slot | null)[] = Array<null>(n).fill(null);
  for (const d of (await db.query("select day, kind, to_char(starts, 'HH24:MI') as start, to_char(ends, 'HH24:MI') as end, break_minutes from roster_pattern_days where pattern_id = $1", [id])).rows) days[d.day] = { start: d.start, end: d.end, breakMinutes: d.break_minutes, kind: d.kind };
  return days;
}
/** Drafts the next stretch of a standing rota. Anyone with any problem that day is left off, and the shift is drafted as open with the reason in its history. */
async function extend(db: PoolClient, org: string, id: string, r: OrgRules, today: string): Promise<number> {
  const s = (await db.query("select *, to_char(anchor, 'YYYY-MM-DD') as anchor_day, to_char(made_to, 'YYYY-MM-DD') as made, to_char(ends_on, 'YYYY-MM-DD') as ends from standing_rosters where id = $1 and active for update", [id])).rows[0];
  if (!s) return 0;
  const from = addDays(s.made, 1) > today ? addDays(s.made, 1) : addDays(today, 1), far = addDays(today, 7 * s.weeks_ahead), to = s.ends && s.ends < far ? s.ends : far, cycle = await cycleOf(db, s.pattern_id);
  if (from > to || !cycle) return 0;
  const team = (await db.query("select person_id, ahead from standing_roster_people where roster_id = $1 order by person_id", [id])).rows as { person_id: string; ahead: number }[];
  const rows: Row[] = team.flatMap((x) => generate(cycle, s.anchor_day, from, to, x.ahead).map((g) => ({ key: `${x.person_id} ${g.date}`, personId: x.person_id, date: g.date, ...g.slot })));
  await db.query("update standing_rosters set made_to = $2 where id = $1", [id, to]);
  if (!rows.length) return 0;
  await lockPeople(db, team.map((x) => x.person_id));
  const locked = (await db.query("select to_char(rota_locked_to, 'YYYY-MM-DD') as day from sites where id = $1", [s.site_id])).rows[0]?.day as string | null;
  if (locked) { const open = rows.filter((x) => x.date > locked); rows.length = 0; rows.push(...open); if (!rows.length) return 0; }
  const { list } = await assess(db, { siteId: s.site_id, role: s.role, qualifications: s.qualifications, instructions: s.instructions, overtime: false }, rows, r);
  // Someone who already has this very shift needs nothing more. Anyone else with a problem leaves an open draft behind.
  const keep = list.filter((x) => !x.problems.some((c) => ["duplicate", "past"].includes(c.rule))), why = new Map<Planned, string>();
  const plan = keep.map((x) => { const own = x.problems.filter((c) => c.rule !== "over-cover"); const y = { ...x, personId: own.length ? null : x.personId, problems: [] }; if (own.length) why.set(y, `${own.map((c) => c.message).join(" ")}`); return y; });
  if (!plan.length) return 0;
  const run = randomUUID(), total = summary(plan);
  await db.query("insert into roster_runs (id, organisation_id, source, standing_id, fingerprint, first_day, last_day, shifts_made, minutes, published) values ($1, $2, 'standing', $3, '', $4, $5, $6, $7, false)", [run, org, id, from, to, total.shifts, total.minutes]);
  await store(db, org, null, plan, { publish: false, reason: "", runId: run, note: (x) => (why.has(x) ? { leftOpen: why.get(x), meantFor: x.key.split(" ")[0] } : {}) });
  await notify(db, org, await peopleCovering(db, s.site_id, ["supervisor"]), { title: "The next part of a rota is drafted and needs checking", body: `${s.name}: ${plural(total.shifts, "shift")}${total.open ? `, ${total.open} without anyone` : ""}`, href: `/office/shifts?week=${from}&site=${s.site_id}` });
  return total.shifts;
}
const saveStanding = action(z.object({ name: z.string().trim().min(2, "Give it a name").max(80), siteId: z.uuid("Choose a site"), patternId: z.uuid("Choose a pattern"), anchor: date, startsOn: date, endsOn: orNone(date), role: roleText, qualifications, instructions, weeksAhead: z.coerce.number().int().min(1).max(12), people: z.array(z.object({ personId: z.uuid(), ahead: z.coerce.number().int().min(0).max(83).default(0) })).min(1, "Choose at least one person").max(100) }), async ({ p, db, audit }, i) => {
  manages(p, i.siteId);
  const today = localParts(new Date()).date;
  if (i.startsOn < today) throw new HttpError(400, "Start today or later", { issues: [{ path: "startsOn", message: "Start today or later" }] });
  const known = (await db.query("select count(*)::int as n from people where id = any($1::uuid[]) and active and (role = 'administrator' or $2 = any(site_ids))", [i.people.map((x) => x.personId), i.siteId])).rows[0].n;
  if (known !== new Set(i.people.map((x) => x.personId)).size || known !== i.people.length) throw new HttpError(400, "Choose people who cover that site, each once");
  const id = (await db.query("insert into standing_rosters (organisation_id, name, site_id, pattern_id, anchor, role, qualifications, instructions, weeks_ahead, made_to, ends_on, created_by) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) returning id", [p.organisationId, i.name, i.siteId, i.patternId, i.anchor, i.role, i.qualifications, i.instructions, i.weeksAhead, addDays(i.startsOn, -1), i.endsOn, p.id])).rows[0].id;
  for (const x of i.people) await db.query("insert into standing_roster_people (organisation_id, roster_id, person_id, ahead) values ($1, $2, $3, $4)", [p.organisationId, id, x.personId, x.ahead]);
  await audit("roster.standing_started", { type: "standing_roster", id }, { name: i.name, site: i.siteId, people: i.people.length });
  return { id, shifts: await extend(db, p.organisationId, id, rules(p), today) };
});
const stopStanding = action(z.object({ id: z.uuid() }), async ({ p, db, audit }, { id }) => {
  need(p, "workforce.manage");
  if (!(await db.query("update standing_rosters set active = false where id = $1 and site_id = any($2::uuid[])", [id, p.siteIds])).rowCount) throw notFoundError("That rota");
  await audit("roster.standing_stopped", { type: "standing_roster", id });
});
/** Every morning, for one organisation. */
export async function extendStanding(db: PoolClient, org: string, today = localParts(new Date()).date): Promise<number> {
  const o = (await db.query("select settings, modules from organisations where id = $1", [org])).rows[0], ids = (await db.query("select id from standing_rosters where active order by id")).rows;
  let made = 0;
  for (const { id } of ids) made += await extend(db, org, id, rulesFor(o.settings, (m) => o.modules.includes(m)), today);
  return made;
}

/** Shifts from an earlier week or month, moved by whole weeks so that Mondays stay Mondays. Goes through the same preview as a pattern. */
const source = action(z.object({ siteId: z.uuid("Choose a site"), from: date, to: date, target: date }).refine((x) => x.to >= x.from && Date.parse(x.to) - Date.parse(x.from) <= 62 * 86_400_000, { path: ["to"], message: "Copy up to two months at a time" }), async ({ p, db }, i) => {
  manages(p, i.siteId);
  const move = wholeWeeks(i.from, i.target);
  if (move < 7) throw new HttpError(400, "Copy to a later week", { issues: [{ path: "target", message: "Copy to a later week" }] });
  const rows = (await db.query<Shift>("select * from shifts where site_id = $1 and status not in ('cancelled') and starts_at >= $2 and starts_at < $3 order by starts_at, person_id limit $4", [i.siteId, fromLondon(i.from, "00:00"), fromLondon(addDays(i.to, 1), "00:00"), MAX_ROWS])).rows;
  if (!rows.length) throw new HttpError(409, "There are no shifts to copy in those dates");
  return { rows: rows.map((s) => { const x = londonShape({ start: s.starts_at, end: s.ends_at }); return { key: s.id, personId: s.person_id, date: addDays(x.date, move), start: x.start, end: x.end, breakMinutes: s.break_minutes, kind: s.kind, role: s.role, qualifications: s.qualifications, instructions: s.instructions, overtime: s.overtime }; }) };
});

export const rosterActions = {
  "roster.preview": preview, "roster.create": createRun, "roster.publish": publish, "roster.copy": source, "shift.create": create, "shift.check": look, "shift.bulk": bulk, "shift.exchange": exchange, "roster.fits": fits, "roster.lock": lockRota, "shift.change": change, "shift.cover": cover, "shift.split": split, "shift.cancel": cancel,
  "shift.answer": answer, "shift.interest": interest, "swap.offer": offer, "swap.take": take, "swap.withdraw": withdraw, "swap.decide": decide,
  "pattern.save": savePattern, "pattern.active": onOff("roster_patterns", "pattern", "pattern"), "template.save": saveTemplate, "template.active": onOff("shift_templates", "template", "template"),
  "coverage.save": saveNeed, "coverage.stop": stopNeed, "standing.save": saveStanding, "standing.stop": stopStanding,
};

// Reading ----------------------------------------------------------------------------------------------------------------------------------

export type RotaRow = Shift & { site_name: string; person_name: string | null; team: string; answer: string | null; started_at: Date | null; finished_at: Date | null; worked_minutes: number | null; start_distance: number | null; radius_metres: number; start_review: "pending" | "accepted" | "queried" | null; start_review_note: string | null; start_review_at: Date | null; cancel_reason: string; last_change: string; exception_reasons: string[]; approval_mode: "manual" | "auto_exception"; warnings: number; wanted: number; swap: string | null };
const rota = `select h.*, s.name as site_name, s.radius_metres, x.display_name as person_name, coalesce(x.team, '') as team, a.status as answer, w.status as swap, (select count(*)::int from shift_exceptions e where e.shift_id = h.id and e.person_id = h.person_id) as warnings,
    (select count(*)::int from open_shift_interest n where n.shift_id = h.id and n.status = 'interested') as wanted
  from shifts h join sites s on s.id = h.site_id left join people x on x.id = h.person_id left join shift_assignments a on a.shift_id = h.id and a.status in ('assigned', 'accepted') left join shift_swap_requests w on w.shift_id = h.id and w.status in ('offered', 'agreed')`;
export type RotaFilter = { site?: string; person?: string; role?: string; status?: string; kind?: string; team?: string; client?: string; contract?: string };
/** The sites a client or contract covers. Contracts belong to the clients module, so without it there is nothing to choose. */
const sitesFor = async (db: PoolClient, p: Principal, f: RotaFilter): Promise<string[]> => {
  const all = f.site ? p.siteIds.filter((s) => s === f.site) : p.siteIds;
  if (!f.client && !f.contract) return all;
  const own = new Set((await db.query("select site_id from items where kind = 'contract' and status = 'active' and ($1::text is null or data->>'client' = $1) and ($2::uuid is null or id = $2)", [f.client || null, f.contract || null])).rows.map((r) => r.site_id));
  return all.filter((s) => own.has(s));
};
export const readRota = (p: Principal, from: string, to: string, f: RotaFilter = {}) => inTenant(p, async ({ db }) => {
  need(p, "workforce.manage");
  return (await db.query<RotaRow>(`${rota} where h.starts_at >= $1 and h.starts_at < $2 and h.site_id = any($3::uuid[]) and ($4::uuid is null or h.person_id = $4) and ($5::text is null or h.role = $5) and ($6::text is null or h.kind = $6) and ($7::text is null or x.team = $7)
    and ($8::text is null and h.status <> 'cancelled' or h.status = $8 or ($8 = 'open' and h.person_id is null and h.status in ('draft', 'scheduled')) or ($8 = 'unanswered' and h.status = 'scheduled' and a.status = 'assigned')) order by h.starts_at, x.display_name nulls first limit 4000`,
    [fromLondon(from, "00:00"), fromLondon(addDays(to, 1), "00:00"), await sitesFor(db, p, f), f.person || null, f.role || null, f.kind || null, f.team || null, f.status || null])).rows;
});
/** What the filters and forms offer. */
export type RotaChoices = { people: { id: string; name: string; team: string; siteIds: string[]; every: boolean }[]; roles: string[]; teams: string[]; qualifications: string[]; clients: string[]; contracts: { id: string; title: string; siteId: string }[] };
export const choices = (p: Principal) => inTenant(p, async ({ db }): Promise<RotaChoices> => {
  need(p, "workforce.manage");
  const people = (await db.query("select id, display_name as name, team, site_ids as \"siteIds\", role = 'administrator' as every, job_title from people where active and (role = 'administrator' or $1 or site_ids && $2::uuid[]) order by role <> 'officer', display_name", [p.role === "administrator", p.siteIds])).rows;
  const roles = (await db.query("select distinct role from shifts where role <> '' and site_id = any($1::uuid[]) union select role from shift_templates where role <> '' union select role from coverage_requirements where role <> '' and site_id = any($1::uuid[]) order by 1", [p.siteIds])).rows.map((r) => r.role as string);
  const papers = p.has("compliance") ? (await db.query("select distinct title from items where kind = 'training' or (kind = 'licence' and title <> 'Other') order by title limit 200")).rows.map((r) => r.title as string) : [];
  const contracts = p.has("clients") ? (await db.query("select id, title, site_id as \"siteId\", data->>'client' as client from items where kind = 'contract' and status = 'active' and site_id = any($1::uuid[]) order by title", [p.siteIds])).rows : [];
  return { people: people.map(({ job_title: _, ...x }) => x), roles: [...new Set([...roles, ...people.map((x) => x.job_title as string).filter(Boolean)])].sort(), teams: [...new Set(people.map((x) => x.team as string).filter(Boolean))].sort(), qualifications: papers, clients: [...new Set(contracts.map((c) => c.client as string))], contracts };
});
export type Pattern = { id: string; name: string; active: boolean; days: (Slot | null)[] };
export type Template = { id: string; name: string; kind: ShiftKind; start: string; end: string; breakMinutes: number; role: string; qualifications: string[]; instructions: string; siteId: string | null; site: string | null; headcount: number; patternId: string | null; version: number; active: boolean };
export type Standing = { id: string; name: string; site: string; pattern: string; weeks: number; made: string; ends: string | null; people: string[] };
export const library = (p: Principal) => inTenant(p, async ({ db }) => {
  need(p, "workforce.manage");
  const patterns: Pattern[] = [];
  for (const x of (await db.query("select id, name, active from roster_patterns order by active desc, name")).rows) patterns.push({ ...x, days: (await cycleOf(db, x.id))! });
  const templates = (await db.query<Template>("select t.id, t.name, t.kind, to_char(t.starts, 'HH24:MI') as start, to_char(t.ends, 'HH24:MI') as end, t.break_minutes as \"breakMinutes\", t.role, t.qualifications, t.instructions, t.site_id as \"siteId\", s.name as site, t.headcount, t.pattern_id as \"patternId\", t.version, t.active from shift_templates t left join sites s on s.id = t.site_id where t.site_id is null or t.site_id = any($1::uuid[]) order by t.active desc, t.name", [p.siteIds])).rows;
  const standing = (await db.query<Standing>("select r.id, r.name, s.name as site, n.name as pattern, r.weeks_ahead as weeks, to_char(r.made_to, 'YYYY-MM-DD') as made, to_char(r.ends_on, 'YYYY-MM-DD') as ends, array(select x.display_name from standing_roster_people y join people x on x.id = y.person_id where y.roster_id = r.id order by 1) as people from standing_rosters r join sites s on s.id = r.site_id join roster_patterns n on n.id = r.pattern_id where r.active and r.site_id = any($1::uuid[]) order by r.name", [p.siteIds])).rows;
  return { patterns, templates, standing };
});
export type CoverageView = { stretches: (Stretch & { site: string })[]; needs: (Requirement & { site: string; contractId: string | null })[]; bySite: { site: string; siteId: string; needed: number; short: number; over: number }[] };
/** Drafts count as planned, so a manager can see whether the draft works before publishing it. Open shifts never count. */
export const readCoverage = (p: Principal, from: string, to: string, f: RotaFilter = {}) => inTenant(p, async ({ db }): Promise<CoverageView> => {
  need(p, "workforce.manage");
  const ids = await sitesFor(db, p, f), names = new Map(p.sites.map((s) => [s.id, s.name])), needs = (await loadNeeds(db, ids, from, to)).filter((n) => (!f.contract || !n.contractId || n.contractId === f.contract) && (!f.role || !n.role || n.role === f.role));
  const stretches = coverage(needs, (await loadCover(db, ids, from, to)).filter((x) => x.filled), from, to);
  const bySite = [...new Set(needs.map((n) => n.siteId))].map((siteId) => ({ siteId, site: names.get(siteId) ?? "", ...coverTotals(stretches.filter((s) => s.siteId === siteId)) })).sort((a, b) => b.short - a.short);
  const every = (await db.query("select id from coverage_requirements where active and site_id = any($1::uuid[])", [ids])).rows.length ? await loadNeeds(db, ids, from, "9999-12-31") : [];
  return { stretches: stretches.map((s) => ({ ...s, site: names.get(s.siteId) ?? "" })), needs: every.map((n) => ({ ...n, site: names.get(n.siteId) ?? "" })), bySite };
});
export type Asked = { person_id: string; name: string; note: string; created_at: Date; problems: Conflict[] };
export type SwapRow = { id: string; status: string; reason: string; shift_id: string; site: string; starts_at: Date; ends_at: Date; from_id: string; from_name: string; to_id: string | null; to_name: string | null; back_id: string | null; back_site: string | null; back_starts: Date | null; back_ends: Date | null; decision_note: string; problems: string[] };
const swaps = `select w.id, w.status, w.reason, w.decision_note, h.id as shift_id, s.name as site, h.starts_at, h.ends_at, f.id as from_id, f.display_name as from_name, t.id as to_id, t.display_name as to_name, b.id as back_id, bs.name as back_site, b.starts_at as back_starts, b.ends_at as back_ends, '{}'::text[] as problems
  from shift_swap_requests w join shifts h on h.id = w.shift_id join sites s on s.id = h.site_id join people f on f.id = w.from_person left join people t on t.id = w.to_person left join shifts b on b.id = w.return_shift_id left join sites bs on bs.id = b.site_id`;
export const openBoard = (p: Principal) => inTenant(p, async ({ db }) => {
  need(p, "workforce.manage");
  const r = rules(p), open: (RotaRow & { asked: Asked[] })[] = [];
  for (const s of (await db.query<RotaRow>(`${rota} where h.person_id is null and h.status in ('draft', 'scheduled') and h.ends_at > now() and h.site_id = any($1::uuid[]) order by h.starts_at limit 200`, [p.siteIds])).rows) {
    const asked = s.wanted ? ((await db.query("select n.person_id, x.display_name as name, n.note, n.created_at from open_shift_interest n join people x on x.id = n.person_id where n.shift_id = $1 and n.status = 'interested' order by n.created_at", [s.id])).rows as Omit<Asked, "problems">[]) : [], found = asked.length ? await checkPeople(db, asked.map((a) => a.person_id), candidate(s), r) : new Map<string, Conflict[]>();
    open.push({ ...s, asked: asked.map((a) => ({ ...a, problems: found.get(a.person_id) ?? [] })) });
  }
  const live = (await db.query<SwapRow>(`${swaps} where w.status in ('offered', 'agreed') and h.starts_at > now() and h.site_id = any($1::uuid[]) order by w.status, h.starts_at`, [p.siteIds])).rows;
  for (const w of live) if (w.to_id && w.status === "agreed") {
    const get = async (id: string, person: string) => (await checkPeople(db, [person], candidate((await db.query<Shift>("select * from shifts where id = $1", [id])).rows[0], [w.shift_id, ...(w.back_id ? [w.back_id] : [])]), r)).get(person)!.map((c) => c.message);
    w.problems = [...(await get(w.shift_id, w.to_id)).map((m) => `${w.to_name}: ${m}`), ...(w.back_id ? (await get(w.back_id, w.from_id)).map((m) => `${w.from_name}: ${m}`) : [])];
  }
  return { open, swaps: live };
});
export type ShiftStory = { shift: RotaRow; history: { when: Date; who: string; action: string; detail: Record<string, unknown> }[]; exceptions: { message: string; reason: string; who: string; person: string; created_at: Date }[]; answers: { name: string; status: string; reason: string; assigned_at: Date; answered_at: Date | null }[]; names: Record<string, string> };
export const shiftStory = (p: Principal, id: string) => inTenant(p, async ({ db }): Promise<ShiftStory> => {
  need(p, "workforce.manage");
  const shift = (await db.query<RotaRow>(`${rota} where h.id = $1 and h.site_id = any($2::uuid[])`, [id, p.siteIds])).rows[0];
  if (!shift) throw notFoundError("That shift");
  const history = (await db.query("select a.created_at as when, coalesce(x.display_name, 'Vardren') as who, a.action, a.detail from audit_events a left join people x on x.id = a.actor_id where a.target_id = $1 order by a.id desc limit 100", [id])).rows as ShiftStory["history"];
  const text = JSON.stringify(history.map((h) => h.detail)), ids = [...new Set(text.match(/[0-9a-f]{8}-[0-9a-f-]{27}/g) ?? [])];
  return { shift, history, names: Object.fromEntries((await db.query("select id, display_name as n from people where id = any($1::uuid[]) union all select id, name from sites where id = any($1::uuid[])", [ids])).rows.map((r) => [r.id, r.n])),
    exceptions: (await db.query("select e.message, e.reason, e.created_at, a.display_name as who, x.display_name as person from shift_exceptions e join people a on a.id = e.accepted_by join people x on x.id = e.person_id where e.shift_id = $1 order by e.id desc", [id])).rows,
    answers: (await db.query("select x.display_name as name, a.status, a.reason, a.assigned_at, a.answered_at from shift_assignments a join people x on x.id = a.person_id where a.shift_id = $1 order by a.assigned_at desc", [id])).rows };
});
/** Planned shifts whose person is no longer clear to work them: a licence ran out, leave was approved, someone went sick. Worked out afresh every time. */
export type Trouble = RotaRow & { problems: Conflict[] };
export const rotaTrouble = (p: Principal, days = 28) => inTenant(p, async ({ db }) => {
  need(p, "workforce.manage");
  const now = new Date(), end = new Date(now.getTime() + days * 86_400_000), r = rules(p);
  const rows = (await db.query<RotaRow>(`${rota} where h.person_id is not null and h.status in ('draft', 'scheduled') and h.starts_at > $1 and h.starts_at < $2 and h.site_id = any($3::uuid[]) order by h.starts_at limit 3000`, [now, end, p.siteIds])).rows;
  const facts = await loadFacts(db, rows.map((s) => s.person_id!), now, end, r), sites = await loadSites(db, [...new Set(rows.map((s) => s.site_id))]);
  const known = new Set((await db.query("select shift_id, person_id, rule from shift_exceptions where shift_id = any($1::uuid[])", [rows.map((s) => s.id)])).rows.map((x) => `${x.shift_id} ${x.person_id} ${x.rule}`));
  const trouble = rows.map((s): Trouble => ({ ...s, problems: judge(candidate(s), facts.get(s.person_id!)!, sites.get(s.site_id)!, r).filter((c) => c.blocking || !known.has(`${s.id} ${s.person_id} ${c.rule}`)) })).filter((s) => s.problems.length);
  const overrides = (await db.query("select min(e.message) as message, e.reason, max(e.created_at) as created_at, a.display_name as who, x.display_name as person, (array_agg(e.shift_id order by h.starts_at))[1] as shift_id, min(h.starts_at) as starts_at, max(h.starts_at) as last, count(*)::int as shifts, s.name as site from shift_exceptions e join shifts h on h.id = e.shift_id join sites s on s.id = h.site_id join people a on a.id = e.accepted_by join people x on x.id = e.person_id where e.created_at > now() - interval '30 days' and h.site_id = any($1::uuid[]) group by e.rule, e.reason, a.display_name, x.display_name, s.name, date_trunc('minute', e.created_at) order by max(e.id) desc limit 100", [p.siteIds])).rows as { message: string; reason: string; created_at: Date; who: string; person: string; shift_id: string; starts_at: Date; last: Date; shifts: number; site: string }[];
  return { trouble, overrides };
});
/** For an officer: open shifts at their sites that they could work, and swaps that concern them. Shifts they are blocked from are not shown. */
export type OpenForMe = { id: string; site_name: string; starts_at: Date; ends_at: Date; role: string; instructions: string; asked: string | null; warnings: string[] };
export const forMe = (p: Principal) => inTenant(p, async ({ db }) => {
  const now = new Date(), far = new Date(now.getTime() + 60 * 86_400_000), r = rules(p);
  const rows = (await db.query("select h.*, s.name as site_name, n.status as asked from shifts h join sites s on s.id = h.site_id left join open_shift_interest n on n.shift_id = h.id and n.person_id = $1 where h.person_id is null and h.status = 'scheduled' and h.starts_at > $2 and h.starts_at < $3 and h.site_id = any($4::uuid[]) order by h.starts_at limit 100", [p.id, now, far, p.siteIds])).rows as (Shift & { site_name: string; asked: string | null })[];
  const open: OpenForMe[] = [];
  if (rows.length && p.seesOpen) { const f = (await loadFacts(db, [p.id], now, far, r)).get(p.id)!, sites = await loadSites(db, p.siteIds); for (const s of rows) { const found = judge(candidate(s), f, sites.get(s.site_id)!, r); if (!found.some((c) => c.blocking)) open.push({ ...s, warnings: found.map((c) => c.message) }); } }
  const list = (await db.query<SwapRow>(`${swaps} where (w.from_person = $1 or w.to_person = $1 or (w.status = 'offered' and w.to_person is null and $3 and h.site_id = any($2::uuid[]))) and h.starts_at > now() and (w.status in ('offered', 'agreed') or w.decided_at > now() - interval '7 days') order by h.starts_at limit 50`, [p.id, p.siteIds, p.maySwap])).rows;
  const mine = (await db.query("select id, display_name as name from people where active and may_swap and role = 'officer' and id <> $1 and site_ids && $2::uuid[] order by display_name", [p.id, p.siteIds])).rows as { id: string; name: string }[];
  return { open, swaps: list, colleagues: mine };
});
