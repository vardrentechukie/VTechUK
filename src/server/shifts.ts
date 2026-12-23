import "server-only";
import type { PoolClient } from "pg";
import { z } from "zod";
import { fromLondon, localParts } from "@/domain/time";
import { timeConflicts } from "@/domain/shift-eligibility";
import { acceptedTime } from "@/domain/record-input";
import { action, inTenant, writeAudit } from "./action";
import { HttpError, notFoundError, refuse } from "./errors";
import { notify, peopleCovering } from "./notify";
import { need, type Principal } from "./principal";

export type ShiftRow = { id: string; site_id: string; site_name: string; person_id: string; person_name: string; starts_at: Date; ends_at: Date; break_minutes: number; overtime: boolean; status: string; started_at: Date | null; finished_at: Date | null; worked_minutes: number | null };
const select = `select h.*, s.name as site_name, p.display_name as person_name from shifts h join sites s on s.id = h.site_id join people p on p.id = h.person_id`;

export async function findShifts(db: PoolClient, p: Principal, f: { from: Date; to: Date; mine?: boolean; statuses?: string[] }): Promise<ShiftRow[]> {
  const mine = f.mine || !(p.can("workforce.manage") || p.can("live.read"));
  return (await db.query<ShiftRow>(`${select} where h.starts_at < $2 and h.ends_at > $1 and ($3::uuid is null or h.person_id = $3) and ($4 or h.site_id = any($5::uuid[]) or h.person_id = $6) and ($7::text[] is null or h.status = any($7)) order by h.starts_at limit 1000`,
    [f.from, f.to, mine ? p.id : null, p.role === "administrator", p.siteIds, p.id, f.statuses ?? null])).rows;
}
export const listShifts = (p: Principal, f: Parameters<typeof findShifts>[2]) => inTenant(p, ({ db }) => findShifts(db, p, f));

/** Reasons this person should not work this shift. Blocking ones stop it; warnings are shown and recorded. */
async function eligibility(db: PoolClient, personId: string, start: Date, end: Date): Promise<{ message: string; blocking: boolean }[]> {
  const out: { message: string; blocking: boolean }[] = [];
  const near = (await db.query("select starts_at, ends_at, break_minutes from shifts where person_id = $1 and status not in ('cancelled', 'missed') and starts_at < $3::timestamptz + interval '7 days' and ends_at > $2::timestamptz - interval '7 days'", [personId, start, end])).rows;
  const shape = (a: Date, b: Date, breakMinutes: number) => ({ date: localParts(a).date, start: localParts(a).time, end: localParts(b).time, breakMinutes });
  out.push(...timeConflicts(shape(start, end, 0), near.map((n) => shape(n.starts_at, n.ends_at, n.break_minutes)), { minRestHours: 11, weeklyHoursLimit: 48 }));
  const day = localParts(start).date, last = localParts(end).date;
  if ((await db.query("select 1 from items where kind = 'leave' and person_id = $1 and status = 'approved' and data->>'startDate' <= $3 and data->>'endDate' >= $2", [personId, day, last])).rowCount) out.push({ message: "They have approved leave on that day.", blocking: true });
  const licences = (await db.query("select status, to_char(expires_on, 'YYYY-MM-DD') as day from items where kind = 'licence' and person_id = $1 and title like 'SIA %'", [personId])).rows;
  const good = licences.some((l) => l.status === "valid" && (!l.day || l.day >= last));
  if (!good) out.push(licences.length ? { message: "Their SIA licence is not checked, or runs out before the shift ends.", blocking: true } : { message: "No SIA licence is on file for them.", blocking: false });
  return out;
}

const create = action(z.object({ siteId: z.uuid(), personId: z.uuid(), date: z.iso.date(), start: z.iso.time({ precision: -1 }), end: z.iso.time({ precision: -1 }), breakMinutes: z.coerce.number().int().min(0).max(240).default(0), overtime: z.coerce.boolean().default(false), acceptWarnings: z.coerce.boolean().default(false) }),
  async ({ p, db, audit }, i) => {
    need(p, "workforce.manage");
    if (!p.siteIds.includes(i.siteId)) throw refuse("You are not assigned to that site");
    const person = (await db.query("select site_ids, role from people where id = $1 and active", [i.personId])).rows[0];
    if (!person) throw notFoundError("That person");
    if (person.role !== "administrator" && !person.site_ids.includes(i.siteId)) throw new HttpError(409, "They are not assigned to that site. Add the site to their profile first.");
    const starts = fromLondon(i.date, i.start);
    let ends = fromLondon(i.date, i.end);
    if (ends <= starts) ends = fromLondon(new Date(Date.parse(i.date) + 86_400_000).toISOString().slice(0, 10), i.end);
    await db.query("select pg_advisory_xact_lock(hashtext($1))", [i.personId]);
    const problems = await eligibility(db, i.personId, starts, ends);
    const blocked = problems.filter((x) => x.blocking);
    if (blocked.length) throw new HttpError(409, blocked.map((x) => x.message).join(" "));
    if (problems.length && !i.acceptWarnings) throw new HttpError(409, `${problems.map((x) => x.message).join(" ")} Tick "Go ahead anyway" to save it.`, { code: "warnings" });
    const { rows } = await db.query("insert into shifts (organisation_id, site_id, person_id, starts_at, ends_at, break_minutes, overtime) values ($1, $2, $3, $4, $5, $6, $7) returning id", [p.organisationId, i.siteId, i.personId, starts, ends, i.breakMinutes, i.overtime]);
    await audit("shift.created", { type: "shift", id: rows[0].id }, { warningsAccepted: problems.map((x) => x.message) });
    await notify(db, p.organisationId, [i.personId], { title: "You have a new shift", href: "/field/shifts" });
    return { id: rows[0].id };
  });

async function load(db: PoolClient, p: Principal, id: string) {
  const row = (await db.query("select * from shifts where id = $1 for update", [id])).rows[0];
  if (!row || (row.person_id !== p.id && !p.siteIds.includes(row.site_id))) throw notFoundError("That shift");
  return row;
}
const timed = z.object({ id: z.uuid(), at: z.iso.datetime().optional() });
const start = action(timed, async ({ p, db, audit }, { id, at }) => {
  const s = await load(db, p, id);
  if (s.person_id !== p.id) throw refuse("Only the person on the shift can start it");
  if (s.status === "on") return;
  if (s.status !== "scheduled" && s.status !== "missed") throw new HttpError(409, "That shift has already finished");
  const when = acceptedTime(at, new Date());
  if (when.getTime() < s.starts_at.getTime() - 3_600_000) throw new HttpError(409, "You can start this shift from one hour before it begins");
  if (when > s.ends_at) throw new HttpError(409, "That shift has already ended. Ask your supervisor to correct it.");
  await db.query("update shifts set status = 'on', started_at = $2 where id = $1", [id, when]);
  await audit("shift.started", { type: "shift", id }, { at: when });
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
  await notify(db, p.organisationId, [s.person_id], { title: "One of your shifts was cancelled", href: "/field/shifts" });
});

const scan = action(z.object({ id: z.uuid(), checkpointId: z.uuid(), code: z.string().trim().max(200).default(""), at: z.iso.datetime().optional() }), async ({ p, db }, i) => {
  if ((await db.query("select 1 from patrol_scans where id = $1", [i.id])).rowCount) return;
  const c = (await db.query("select site_id, data from items where id = $1 and kind = 'checkpoint' and status = 'active'", [i.checkpointId])).rows[0];
  if (!c || !p.siteIds.includes(c.site_id)) throw notFoundError("That checkpoint");
  if (c.data.code && String(c.data.code).trim().toLowerCase() !== i.code.toLowerCase()) throw new HttpError(409, "That code does not match this checkpoint");
  await db.query("insert into patrol_scans (id, organisation_id, checkpoint_id, site_id, person_id, scanned_at) values ($1, $2, $3, $4, $5, $6)", [i.id, p.organisationId, i.checkpointId, c.site_id, p.id, acceptedTime(i.at, new Date())]);
});
export const shiftActions = { "shift.create": create, "shift.start": start, "shift.finish": finish, "shift.approve": approve, "shift.cancel": cancel, "patrol.scan": scan };

export type CheckpointRow = { id: string; name: string; site_id: string; site_name: string; needs_code: boolean; last_at: Date | null; last_by: string | null };
export const listCheckpoints = (p: Principal) => inTenant(p, async ({ db }) =>
  (await db.query<CheckpointRow>(`select i.id, i.title as name, i.site_id, s.name as site_name, coalesce(i.data->>'code', '') <> '' as needs_code, l.scanned_at as last_at, l.who as last_by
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
