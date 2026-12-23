import "server-only";
import { randomInt, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { addDays, fromLondon, localParts } from "@/domain/time";
import { averagingWeeks, weekHours, workingTimeConflicts, type Worked } from "@/domain/working-time";
import { availabilityConflicts, timeConflicts } from "@/domain/shift-eligibility";
import { createRecord } from "./records";
import { acceptedTime } from "@/domain/record-input";
import { action, inTenant, writeAudit } from "./action";
import { HttpError, notFoundError, refuse } from "./errors";
import { notify, peopleCovering } from "./notify";
import { need, type Principal } from "./principal";

export type ShiftRow = { id: string; site_id: string; site_name: string; person_id: string; person_name: string; starts_at: Date; ends_at: Date; break_minutes: number; overtime: boolean; status: string; started_at: Date | null; finished_at: Date | null; worked_minutes: number | null; /** Metres from the site when they booked on. Null if the phone did not say. */ start_distance: number | null; radius_metres: number };
const select = `select h.*, s.name as site_name, s.radius_metres, p.display_name as person_name from shifts h join sites s on s.id = h.site_id join people p on p.id = h.person_id`;

export async function findShifts(db: PoolClient, p: Principal, f: { from: Date; to: Date; mine?: boolean; statuses?: string[] }): Promise<ShiftRow[]> {
  const mine = f.mine || !(p.can("workforce.manage") || p.can("live.read"));
  return (await db.query<ShiftRow>(`${select} where h.starts_at < $2 and h.ends_at > $1 and ($3::uuid is null or h.person_id = $3) and ($4 or h.site_id = any($5::uuid[]) or h.person_id = $6) and ($7::text[] is null or h.status = any($7)) order by h.starts_at limit 1000`,
    [f.from, f.to, mine ? p.id : null, p.role === "administrator", p.siteIds, p.id, f.statuses ?? null])).rows;
}
export const listShifts = (p: Principal, f: Parameters<typeof findShifts>[2]) => inTenant(p, ({ db }) => findShifts(db, p, f));

type Candidate = { personId: string; siteId: string; start: Date; end: Date; breakMinutes: number };
export type Problem = { message: string; blocking: boolean };
/**
 * Every reason this person should not work this shift. Blocking ones stop it. The rest are shown, and recorded if someone goes ahead anyway.
 * Checks that belong to a module the company does not use are left out, so an empty register never stops a rota.
 */
async function eligibility(db: PoolClient, p: Principal, c: Candidate): Promise<Problem[]> {
  const out: Problem[] = [];
  const stop = (message: string) => out.push({ message, blocking: true }), warn = (message: string) => out.push({ message, blocking: false });
  const permanentPresence = p.settings.permanentPresence === true;
  const others: Worked[] = (await db.query("select starts_at as start, ends_at as end, break_minutes from shifts where person_id = $1 and status not in ('cancelled', 'missed') and starts_at > $2::timestamptz - make_interval(weeks => $3) and starts_at < $2::timestamptz + interval '8 days'", [c.personId, c.end, averagingWeeks(permanentPresence) + 1])).rows.map((r) => ({ start: r.start, end: r.end, breakMinutes: r.break_minutes }));
  const shape = (w: Worked) => ({ date: localParts(w.start).date, start: localParts(w.start).time, end: localParts(w.end).time, breakMinutes: w.breakMinutes });
  out.push(...timeConflicts(shape(c), others.map(shape), { minRestHours: 11, weeklyHoursLimit: Infinity }));
  const day = localParts(c.start).date, last = localParts(c.end).date, opens = addDays(last, -7 * averagingWeeks(permanentPresence));
  const items = (await db.query("select kind, title, status, data, site_id, to_char(expires_on, 'YYYY-MM-DD') as expires from items where person_id = $1 and kind in ('leave', 'absence', 'licence', 'right-to-work', 'induction', 'restriction', 'screening', 'availability')", [c.personId])).rows as { kind: string; title: string; status: string; data: Record<string, string | number | string[]>; site_id: string | null; expires: string | null }[];
  const of = (kind: string) => items.filter((i) => i.kind === kind), covers = (i: { status: string; expires: string | null }) => i.status === "valid" && (!i.expires || i.expires >= last);
  const site = (await db.query("select licence_type, induction_required from sites where id = $1", [c.siteId])).rows[0];
  const person = (await db.query("select opted_out_on from people where id = $1", [c.personId])).rows[0];

  const leave = of("leave").filter((l) => l.status === "approved");
  const leaveDays = leave.reduce((n, l) => { const a = String(l.data.startDate) > opens ? String(l.data.startDate) : opens, b = String(l.data.endDate) < last ? String(l.data.endDate) : last; return n + Math.max(0, (Date.parse(b) - Date.parse(a)) / 86_400_000 + 1); }, 0);
  out.push(...workingTimeConflicts(c, others, { permanentPresence, optedOut: !!person?.opted_out_on, leaveDays }));
  if (p.has("people")) {
    if (leave.some((l) => String(l.data.startDate) <= last && String(l.data.endDate) >= day)) stop("They have approved leave on that day.");
    if (of("absence").some((a) => a.status === "active" && a.data.absenceType === "Sickness" && String(a.data.startDate) <= last && (!a.data.endDate || String(a.data.endDate) >= day))) stop("They are recorded as off sick.");
    const free = of("availability").filter((a) => a.status === "active" && (a.data.days || a.data.earliest || a.data.latest)).map((a) => ({ days: a.data.days, earliest: a.data.earliest, latest: a.data.latest, from: a.data.fromDate, until: a.data.untilDate }));
    out.push(...availabilityConflicts(shape(c), free));
    if (of("restriction").some((r) => r.status === "active" && (!r.site_id || r.site_id === c.siteId) && (!r.expires || r.expires >= day))) stop("They have a restriction on working at that site.");
  }
  if (p.has("compliance")) {
    const licences = of("licence").filter((l) => l.title.startsWith("SIA ")), wanted = String(site?.licence_type ?? "");
    const right = licences.filter((l) => !wanted || l.title === wanted);
    if (!right.some(covers)) { if (licences.length || wanted) stop(wanted && !right.length ? `This site needs ${wanted}, and they do not have it on file.` : "Their SIA licence is not checked, or runs out before the shift ends."); else warn("No SIA licence is on file for them."); }
    const rights = of("right-to-work").filter((r) => r.status !== "withdrawn");
    if (!rights.length) warn("No right-to-work check is on file for them.");
    else if (!rights.some(covers)) stop("Their right-to-work check is not complete, or runs out before the shift ends.");
    else {
      const limits = rights.filter(covers).map((r) => Number(r.data.weeklyLimit ?? 0)), limit = limits.some((n) => !n) ? 0 : Math.max(...limits);
      const monday = fromLondon(addDays(day, -((new Date(day).getUTCDay() + 6) % 7)), "00:00");
      if (limit && weekHours([...others, c], monday) > limit) stop(`This takes them over the ${limit} hours a week their right to work allows.`);
    }
    if (of("screening").some((x) => x.status === "refused")) stop("They were not cleared by screening.");
    if (site?.induction_required && !of("induction").some((i) => i.site_id === c.siteId && covers(i))) warn("They have not had an induction for this site.");
  }
  return out;
}
/** Refuses a blocked shift, and an unconfirmed one with warnings. Returns the warnings that were accepted. */
async function clearToWork(db: PoolClient, p: Principal, c: Candidate, accept: boolean): Promise<string[]> {
  const person = (await db.query("select site_ids, role from people where id = $1 and active", [c.personId])).rows[0];
  if (!person) throw notFoundError("That person");
  if (person.role !== "administrator" && !person.site_ids.includes(c.siteId)) throw new HttpError(409, "They are not assigned to that site. Add the site to their profile first.");
  await db.query("select pg_advisory_xact_lock(hashtext($1))", [c.personId]);
  const problems = await eligibility(db, p, c), text = (list: Problem[]) => list.map((x) => x.message).join(" "), blocked = problems.filter((x) => x.blocking);
  if (blocked.length) throw new HttpError(409, text(blocked));
  if (problems.length && !accept) throw new HttpError(409, `${text(problems)} Tick "Go ahead anyway" to save it.`, { code: "warnings" });
  return problems.map((x) => x.message);
}

const create = action(z.object({ siteId: z.uuid(), personId: z.uuid(), date: z.iso.date(), start: z.iso.time({ precision: -1 }), end: z.iso.time({ precision: -1 }), breakMinutes: z.coerce.number().int().min(0).max(240).default(0), overtime: z.coerce.boolean().default(false), acceptWarnings: z.coerce.boolean().default(false) }),
  async ({ p, db, audit }, i) => {
    need(p, "workforce.manage");
    if (!p.siteIds.includes(i.siteId)) throw refuse("You are not assigned to that site");
    const starts = fromLondon(i.date, i.start);
    let ends = fromLondon(i.date, i.end);
    if (ends <= starts) ends = fromLondon(new Date(Date.parse(i.date) + 86_400_000).toISOString().slice(0, 10), i.end);
    const accepted = await clearToWork(db, p, { personId: i.personId, siteId: i.siteId, start: starts, end: ends, breakMinutes: i.breakMinutes }, i.acceptWarnings);
    const { rows } = await db.query("insert into shifts (organisation_id, site_id, person_id, starts_at, ends_at, break_minutes, overtime) values ($1, $2, $3, $4, $5, $6, $7) returning id", [p.organisationId, i.siteId, i.personId, starts, ends, i.breakMinutes, i.overtime]);
    await audit("shift.created", { type: "shift", id: rows[0].id }, { warningsAccepted: accepted });
    await notify(db, p.organisationId, [i.personId], { title: "You have a new shift", href: "/field/shifts", now: starts.getTime() - Date.now() < 12 * 3_600_000 });
    return { id: rows[0].id };
  });

async function load(db: PoolClient, p: Principal, id: string) {
  const row = (await db.query("select * from shifts where id = $1 for update", [id])).rows[0];
  if (!row || (row.person_id !== p.id && !p.siteIds.includes(row.site_id))) throw notFoundError("That shift");
  return row;
}
const timed = z.object({ id: z.uuid(), at: z.iso.datetime().optional() });
const start = action(timed.extend({ /** Metres from the site, worked out on the phone. */ distance: z.number().int().min(0).max(20_100_000).nullish() }), async ({ p, db, audit }, { id, at, distance }) => {
  const s = await load(db, p, id);
  if (s.person_id !== p.id) throw refuse("Only the person on the shift can start it");
  if (s.status === "on") return;
  if (s.status !== "scheduled" && s.status !== "missed") throw new HttpError(409, "That shift has already finished");
  const when = acceptedTime(at, new Date());
  if (when.getTime() < s.starts_at.getTime() - 3_600_000) throw new HttpError(409, "You can start this shift from one hour before it begins");
  if (when > s.ends_at) throw new HttpError(409, "That shift has already ended. Ask your supervisor to correct it.");
  // Instructions that must be signed first. A start made without signal is still accepted, or the officer's hours would be lost, and is flagged.
  const unsigned = await unsignedBeforeBooking(db, p, s.site_id);
  if (unsigned.length && Date.now() - when.getTime() < 120_000) throw new HttpError(409, `Read and sign "${unsigned[0].title}" before you start.`, { code: "sign-first" });
  if (unsigned.length) await audit("shift.started_unsigned", { type: "shift", id }, { documents: unsigned.map((d) => d.title) });
  await db.query("update shifts set status = 'on', started_at = $2, start_distance = $3 where id = $1", [id, when, distance ?? null]);
  await audit("shift.started", { type: "shift", id }, { at: when, ...(distance != null && { metresFromSite: distance }) });
});
const finish = action(timed, async ({ p, db, audit }, { id, at }) => {
  const s = await load(db, p, id);
  if (s.person_id !== p.id) throw refuse("Only the person on the shift can end it");
  if (s.status === "finished") return;
  if (s.status !== "on") throw new HttpError(409, "That shift has not been started");
  if ((await db.query("select 1 from records where author_id = $1 and type = 'lone_worker_check' and status in ('active', 'overdue')", [p.id])).rowCount) throw new HttpError(409, "Close your lone-worker check first, so the control room knows you are safe");
  const when = acceptedTime(at, new Date());
  // Paid from the planned start if someone books on early, to the minute they finish.
  const from = Math.max(s.started_at.getTime(), s.starts_at.getTime());
  const worked = Math.max(0, Math.round((when.getTime() - from) / 60_000) - s.break_minutes);
  await db.query("update shifts set status = 'finished', finished_at = $2, worked_minutes = $3 where id = $1", [id, when, worked]);
  await audit("shift.finished", { type: "shift", id }, { at: when, workedMinutes: worked });
});
const approve = action(z.object({ id: z.uuid(), workedMinutes: z.coerce.number().int().min(0).max(1440), reason: z.string().trim().max(300).default("") }), async ({ p, db, audit }, i) => {
  need(p, "workforce.manage");
  const s = await load(db, p, i.id);
  if (s.person_id === p.id) throw refuse("Someone else has to approve your own hours");
  if (!["finished", "missed", "on", "approved"].includes(s.status)) throw new HttpError(409, "Those hours cannot be approved yet");
  if (s.worked_minutes !== i.workedMinutes && i.reason.length < 5) throw new HttpError(400, "Say why the hours are being changed", { issues: [{ path: "reason", message: "Say why the hours are being changed" }] });
  await db.query("update shifts set status = 'approved', worked_minutes = $2, approved_by = $3 where id = $1", [i.id, i.workedMinutes, p.id]);
  await audit("shift.approved", { type: "shift", id: i.id }, { from: s.worked_minutes, to: i.workedMinutes, reason: i.reason });
});
const cancel = action(z.object({ id: z.uuid() }), async ({ p, db, audit }, { id }) => {
  need(p, "workforce.manage");
  const s = await load(db, p, id);
  if (s.status !== "scheduled") throw new HttpError(409, "Only a shift that has not started can be cancelled");
  await db.query("update shifts set status = 'cancelled' where id = $1", [id]);
  await audit("shift.cancelled", { type: "shift", id });
  await notify(db, p.organisationId, [s.person_id], { title: "One of your shifts was cancelled", href: "/field/shifts", now: s.starts_at.getTime() - Date.now() < 12 * 3_600_000 });
});

/** Gives a shift to someone else: the old one is cancelled and the new one goes through every check. */
const cover = action(z.object({ id: z.uuid(), personId: z.uuid(), acceptWarnings: z.coerce.boolean().default(false) }), async ({ p, db, audit }, i) => {
  need(p, "workforce.manage");
  const s = await load(db, p, i.id);
  if (!["scheduled", "missed"].includes(s.status) || s.ends_at <= new Date()) throw new HttpError(409, "That shift can no longer be given to someone else");
  if (s.person_id === i.personId) throw new HttpError(400, "Choose someone else");
  const accepted = await clearToWork(db, p, { personId: i.personId, siteId: s.site_id, start: s.starts_at, end: s.ends_at, breakMinutes: s.break_minutes }, i.acceptWarnings);
  await db.query("update shifts set status = 'cancelled' where id = $1", [i.id]);
  const { rows } = await db.query("insert into shifts (organisation_id, site_id, person_id, starts_at, ends_at, break_minutes, overtime) values ($1, $2, $3, $4, $5, $6, $7) returning id", [p.organisationId, s.site_id, i.personId, s.starts_at, s.ends_at, s.break_minutes, s.overtime]);
  await audit("shift.covered", { type: "shift", id: rows[0].id }, { from: s.person_id, to: i.personId, replaces: i.id, warningsAccepted: accepted });
  await notify(db, p.organisationId, [i.personId], { title: "You have a new shift", href: "/field/shifts", now: s.starts_at.getTime() - Date.now() < 12 * 3_600_000 });
  await notify(db, p.organisationId, [s.person_id], { title: "One of your shifts was given to someone else", href: "/field/shifts", now: s.starts_at.getTime() - Date.now() < 12 * 3_600_000 });
  return { id: rows[0].id };
});
/** Everyone assigned to the site, best placed first: clear to work, then with warnings, then blocked with the reason. */
export const findCover = (p: Principal, id: string) => inTenant(p, async ({ db }) => {
  need(p, "workforce.manage");
  const shift = (await db.query<ShiftRow>(`${select} where h.id = $1`, [id])).rows[0];
  if (!shift || !p.siteIds.includes(shift.site_id)) throw notFoundError("That shift");
  const people = (await db.query("select x.id, x.display_name as name, (select i.title from items i where i.kind = 'availability' and i.person_id = x.id and i.status = 'active' order by i.updated_at desc limit 1) as availability from people x where x.active and x.role = 'officer' and $1 = any(x.site_ids) and x.id <> $2 order by x.display_name", [shift.site_id, shift.person_id])).rows as { id: string; name: string; availability: string | null }[];
  const list = [];
  for (const x of people) list.push({ ...x, problems: await eligibility(db, p, { personId: x.id, siteId: shift.site_id, start: shift.starts_at, end: shift.ends_at, breakMinutes: shift.break_minutes }) });
  const rank = (x: { problems: Problem[] }) => (x.problems.some((y) => y.blocking) ? 100 : x.problems.length);
  return { shift, people: list.sort((a, b) => rank(a) - rank(b)) };
});
/** Published instructions for this site, or for everyone, that must be signed before a shift starts and that this person has not signed. */
export async function unsignedBeforeBooking(db: PoolClient, p: Principal, siteId: string): Promise<{ id: string; title: string }[]> {
  if (!p.has("documents")) return [];
  return (await db.query("select d.id, d.title from documents d where d.status = 'published' and d.before_booking and (d.site_id is null or d.site_id = $1) and not exists (select 1 from document_signatures g where g.document_id = d.id and g.version = d.current_version and g.person_id = $2) order by d.title", [siteId, p.id])).rows;
}

/** Who is working today and whether their papers are in order: one line a person, for an assessor or a client. */
export type Ready = { id: string; name: string; site: string; status: string; licence: string | null; rightToWork: string | null; screening: string | null; induction: string | null };
export const readiness = (p: Principal) => inTenant(p, async ({ db }): Promise<Ready[]> => {
  need(p, "compliance.manage", "compliance");
  const day = localParts(new Date()).date, state = (kind: string, extra = "") => `(select case when bool_or(i.status in ('valid', 'cleared') and (i.expires_on is null or i.expires_on >= $3::date)) then 'good' when bool_or(i.status = 'limited' and (i.expires_on is null or i.expires_on >= $3::date)) then 'limited' when count(*) > 0 then 'bad' end from items i where i.kind = '${kind}' and i.person_id = h.person_id and i.status <> 'withdrawn' ${extra})`;
  return (await db.query(`select h.id, x.display_name as name, s.name as site, h.status, ${state("licence", "and i.title like 'SIA %' and (s.licence_type = '' or i.title = s.licence_type)")} as licence, ${state("right-to-work")} as "rightToWork", ${state("screening")} as screening, case when s.induction_required then coalesce(${state("induction", "and i.site_id = h.site_id")}, 'none') else 'not needed' end as induction
    from shifts h join people x on x.id = h.person_id join sites s on s.id = h.site_id where h.starts_at < $2 and h.ends_at > $1 and h.status not in ('cancelled', 'missed') and h.site_id = any($4::uuid[]) order by s.name, x.display_name`, [fromLondon(day, "00:00"), fromLondon(addDays(day, 1), "00:00"), day, p.siteIds])).rows;
});

const scan = action(z.object({ id: z.uuid(), checkpointId: z.uuid(), code: z.string().trim().max(200).default(""), method: z.enum(["tap", "typed", "qr", "nfc"]).default("tap"), answers: z.array(z.object({ q: z.string().max(300), yes: z.boolean() })).max(10).default([]), note: z.string().trim().max(1000).default(""), at: z.iso.datetime().optional() }), async (ctx, i) => {
  const { p, db } = ctx;
  if ((await db.query("select 1 from patrol_scans where id = $1", [i.id])).rowCount) return;
  const c = (await db.query("select title, site_id, data from items where id = $1 and kind = 'checkpoint' and status = 'active'", [i.checkpointId])).rows[0];
  if (!c || !p.siteIds.includes(c.site_id)) throw notFoundError("That checkpoint");
  if (c.data.code && String(c.data.code).trim().toLowerCase() !== i.code.toLowerCase()) throw new HttpError(409, "That code does not match this checkpoint");
  await db.query("insert into patrol_scans (id, organisation_id, checkpoint_id, site_id, person_id, scanned_at, answers, method) values ($1, $2, $3, $4, $5, $6, $7, $8)", [i.id, p.organisationId, i.checkpointId, c.site_id, p.id, acceptedTime(i.at, new Date()), JSON.stringify(i.answers), i.method]);
  const wrong = i.answers.filter((a) => !a.yes);
  if (wrong.length) { await createRecord(ctx, { id: randomUUID(), type: "form_submission", siteId: c.site_id, title: `Problem at ${c.title}`.slice(0, 160), body: [...wrong.map((a) => `${a.q} No.`), i.note].filter(Boolean).join("\n"), occurredAt: i.at }); await notify(db, p.organisationId, (await peopleCovering(db, c.site_id, ["supervisor"])).filter((x) => x !== p.id), { title: "A patrol found a problem", body: c.title, href: "/office/records?type=form_submission" }); }
});
/** Gives every checkpoint at the person's sites that has no code a random one, ready to print. */
const codes = action(z.object({}), async ({ p, db, audit }) => {
  need(p, "ops.manage");
  const letters = "ABCDEFGHJKMNPQRSTUVWXYZ23456789", bare = (await db.query("select id from items where kind = 'checkpoint' and status = 'active' and coalesce(data->>'code', '') = '' and site_id = any($1::uuid[]) for update", [p.siteIds])).rows;
  for (const c of bare) {
    const code = Array.from({ length: 8 }, () => letters[randomInt(letters.length)]).join("");
    await db.query("update items set data = data || jsonb_build_object('code', $2::text), version = version + 1, updated_at = now() where id = $1", [c.id, code]);
    await db.query("insert into item_versions (organisation_id, item_id, version, title, data, status, changed_by, reason) select organisation_id, id, version, title, data, status, $2, 'Code made' from items where id = $1", [c.id, p.id]);
  }
  await audit("patrol.codes_made", undefined, { checkpoints: bare.length });
});
export const checkpointTags = (p: Principal) => inTenant(p, async ({ db }) => { need(p, "ops.manage"); return (await db.query("select i.id, i.title as name, s.name as site, coalesce(i.data->>'code', '') as code from items i join sites s on s.id = i.site_id where i.kind = 'checkpoint' and i.status = 'active' and i.site_id = any($1::uuid[]) order by s.name, (i.data->>'order')::numeric nulls last, i.title", [p.siteIds])).rows as { id: string; name: string; site: string; code: string }[]; });
/** Where the officer's phone measures its distance from. */
export const sitePlace = async (db: PoolClient, siteId: string) => (await db.query("select latitude as lat, longitude as lng from sites where id = $1 and latitude is not null and longitude is not null", [siteId])).rows[0] as { lat: number; lng: number } | undefined;
export const shiftActions = { "patrol.codes": codes, "shift.create": create, "shift.start": start, "shift.finish": finish, "shift.approve": approve, "shift.cancel": cancel, "shift.cover": cover, "patrol.scan": scan };

export type CheckpointRow = { id: string; name: string; site_id: string; site_name: string; needs_code: boolean; questions: string | null; last_at: Date | null; last_by: string | null };
export const listCheckpoints = (p: Principal) => inTenant(p, async ({ db }) =>
  (await db.query<CheckpointRow>(`select i.id, i.title as name, i.site_id, s.name as site_name, coalesce(i.data->>'code', '') <> '' as needs_code, i.data->>'questions' as questions, l.scanned_at as last_at, l.who as last_by
    from items i join sites s on s.id = i.site_id
    left join lateral (select c.scanned_at, x.display_name as who from patrol_scans c join people x on x.id = c.person_id where c.checkpoint_id = i.id order by c.scanned_at desc limit 1) l on true
    where i.kind = 'checkpoint' and i.status = 'active' and i.site_id = any($1::uuid[]) order by s.name, (i.data->>'order')::numeric nulls last, i.title`, [p.siteIds])).rows);

/** For the officer's home page: colleagues on shift at the same site, and which checkpoints have been visited since the shift began. */
export async function shiftCompany(db: PoolClient, p: Principal, shift: ShiftRow): Promise<{ names: string[]; done: number; total: number }> {
  if (shift.person_id !== p.id) throw refuse();
  const names = (await db.query("select p.display_name as n from shifts h join people p on p.id = h.person_id where h.site_id = $1 and h.status = 'on' and h.person_id <> $2 order by n", [shift.site_id, p.id])).rows.map((r) => r.n as string);
  const c = (await db.query("select count(*)::int as total, count(*) filter (where exists (select 1 from patrol_scans s where s.checkpoint_id = i.id and s.scanned_at >= $2))::int as done from items i where i.kind = 'checkpoint' and i.status = 'active' and i.site_id = $1", [shift.site_id, shift.started_at ?? shift.starts_at])).rows[0];
  return { names, done: c.done, total: c.total };
}

/** Fifteen minutes after a shift should have started with nobody booked on, it is marked missed and the site's managers are told. */
export async function sweepMissedShifts(db: PoolClient, org: string): Promise<number> {
  const { rows } = await db.query("update shifts set status = 'missed' where status = 'scheduled' and starts_at < now() - interval '15 minutes' returning id, site_id");
  for (const s of rows) {
    await writeAudit(db, org, null, "shift.missed", { type: "shift", id: s.id });
    await notify(db, org, await peopleCovering(db, s.site_id, ["controller", "supervisor"]), { title: "Nobody has booked on for a shift", href: "/control", urgent: true });
  }
  return rows.length;
}
