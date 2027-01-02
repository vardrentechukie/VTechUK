import "server-only";
import { raiseWorkOrder } from "./fm";
import { autoApproveShift } from "./pay-exception";
import { randomInt, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { addDays, fromLondon, localParts, timeText } from "@/domain/time";
import { createRecord, saveVersion } from "./records";
import { acceptedTime } from "@/domain/record-input";
import { distanceText } from "@/domain/patrol";
import { current, roundOf, windows } from "@/domain/patrol-rounds";
import { action, inTenant, writeAudit } from "./action";
import { checkPeopleNoted, type Conflict } from "./eligibility";
import { HttpError, notFoundError, refuse } from "./errors";
import { notify, peopleCovering } from "./notify";
import { need, type Principal } from "./principal";
import { rules } from "./roster";

export type ShiftRow = { id: string; site_id: string; site_name: string; person_id: string; person_name: string; starts_at: Date; ends_at: Date; break_minutes: number; overtime: boolean; status: string; started_at: Date | null; finished_at: Date | null; worked_minutes: number | null; /** Metres from the site when they booked on. Null if the phone did not say. */ start_distance: number | null; radius_metres: number;
  start_review: "pending" | "accepted" | "queried" | null; start_review_note: string | null;
  role: string; instructions: string; version: number; cancel_reason: string; last_change: string; /** Whether the person has confirmed it. */ answer: string | null };
const select = `select h.*, s.name as site_name, s.radius_metres, p.display_name as person_name, a.status as answer from shifts h join sites s on s.id = h.site_id join people p on p.id = h.person_id left join shift_assignments a on a.shift_id = h.id and a.status in ('assigned', 'accepted')`;

/** Shifts that belong to someone. Drafts are left out, because nobody outside the rota should act on a plan that is not published. */
export async function findShifts(db: PoolClient, p: Principal, f: { from: Date; to: Date; mine?: boolean; statuses?: string[] }): Promise<ShiftRow[]> {
  const mine = f.mine || !(p.can("workforce.manage") || p.can("live.read"));
  return (await db.query<ShiftRow>(`${select} where h.status <> 'draft' and h.starts_at < $2 and h.ends_at > $1 and ($3::uuid is null or h.person_id = $3) and ($4 or h.site_id = any($5::uuid[]) or h.person_id = $6) and ($7::text[] is null or h.status = any($7)) order by h.starts_at limit 1000`,
    [f.from, f.to, mine ? p.id : null, p.role === "administrator", p.siteIds, p.id, f.statuses ?? null])).rows;
}
export const listShifts = (p: Principal, f: Parameters<typeof findShifts>[2]) => inTenant(p, ({ db }) => findShifts(db, p, f));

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
  await db.query("update shift_assignments set status = 'accepted', answered_at = now() where shift_id = $1 and status = 'assigned'", [id]);
  await audit("shift.started", { type: "shift", id }, { at: when, ...(distance != null && { metresFromSite: distance }) });
  // At sites that ask for it, a clock-in outside the site's area, or with no location, goes to a supervisor. The officer is clocked in either way:
  // a phone that cannot find itself must never cost anyone their hours.
  const site = (await db.query("select name, radius_metres, clockin_check and latitude is not null and longitude is not null as checks from sites where id = $1", [s.site_id])).rows[0];
  if (site?.checks && (distance == null || distance > site.radius_metres)) {
    await db.query("update shifts set start_review = 'pending', start_review_by = null, start_review_at = null, start_review_note = null where id = $1", [id]);
    await audit("shift.start_flagged", { type: "shift", id }, { metresFromSite: distance ?? null, allowedMetres: site.radius_metres });
    await notify(db, p.organisationId, (await peopleCovering(db, s.site_id, ["supervisor", "administrator"])).filter((x) => x !== p.id), { title: distance == null ? `${p.name} clocked in at ${site.name} without a location` : `${p.name} clocked in ${distanceText(distance)} from ${site.name}`, body: "Check it and accept it or ask them about it.", href: `/office/shifts/${id}` });
  }
});
/** A supervisor accepts a clock-in that was far from the site, or asks the officer about it. */
const reviewStart = action(z.object({ id: z.uuid(), outcome: z.enum(["accepted", "queried"]), note: z.string().trim().max(500).default("") }), async ({ p, db, audit }, i) => {
  need(p, "workforce.manage");
  const s = await load(db, p, i.id);
  if (s.person_id === p.id) throw refuse("Someone else has to check your own clock-in");
  if (!s.start_review) throw new HttpError(409, "That clock-in does not need checking");
  if (i.outcome === "queried" && i.note.length < 3) throw new HttpError(400, "Say what you want to ask them", { issues: [{ path: "note", message: "Say what you want to ask them" }] });
  await db.query("update shifts set start_review = $2, start_review_by = $3, start_review_at = now(), start_review_note = $4 where id = $1", [i.id, i.outcome, p.id, i.note]);
  await audit(i.outcome === "accepted" ? "shift.start_accepted" : "shift.start_queried", { type: "shift", id: i.id }, { note: i.note || undefined });
  if (i.outcome === "queried") await notify(db, p.organisationId, [s.person_id], { title: `${p.name} has a question about your clock-in`, body: i.note, href: "/field/shifts", urgent: true });
});
const finish = action(timed, async ({ p, db, audit }, { id, at }) => {
  const s = await load(db, p, id);
  if (s.person_id !== p.id) throw refuse("Only the person on the shift can end it");
  if (s.status === "finished") return;
  if (s.status !== "on") throw new HttpError(409, "That shift has not been started");
  const when = acceptedTime(at, new Date());
  // Booking off is the officer saying they are safe and done, so any lone-worker check closes with it.
  const checks = (await db.query("update records set status = 'resolved', resolved_at = now(), version = version + 1, updated_at = now() where author_id = $1 and type = 'lone_worker_check' and status in ('active', 'overdue') returning id, site_id, due_at < now() as late", [p.id])).rows;
  for (const c of checks) {
    await saveVersion(db, p.organisationId, p.id, c.id, "Closed when they finished their shift");
    await audit("lone_worker.closed_by_finish", { type: "record", id: c.id }, { shift: id });
    if (c.late) await notify(db, p.organisationId, await peopleCovering(db, c.site_id, ["controller", "supervisor"]), { title: "A lone worker who missed a check-in has finished their shift and is safe", href: "/control", urgent: true });
  }
  // Paid from the planned start if someone books on early, to the minute they finish.
  const from = Math.max(s.started_at.getTime(), s.starts_at.getTime());
  const worked = Math.max(0, Math.round((when.getTime() - from) / 60_000) - s.break_minutes);
  await db.query("update shifts set status = 'finished', finished_at = $2, worked_minutes = $3 where id = $1", [id, when, worked]);
  await audit("shift.finished", { type: "shift", id }, { at: when, workedMinutes: worked });
  // On sites that approve clean shifts automatically, this one is checked now.
  await autoApproveShift(db, p.organisationId, id, checks.filter((c) => c.late).length);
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
/** Everyone assigned to the site, best placed first: clear to work, then with warnings, then blocked with the reason. */
export const findCover = (p: Principal, id: string) => inTenant(p, async ({ db }) => {
  need(p, "workforce.manage");
  const s = (await db.query("select * from shifts where id = $1", [id])).rows[0];
  if (!s || !p.siteIds.includes(s.site_id)) throw notFoundError("That shift");
  const people = (await db.query("select x.id, x.display_name as name, (select i.title from items i where i.kind = 'availability' and i.person_id = x.id and i.status = 'active' order by i.updated_at desc limit 1) as availability from people x where x.active and x.role = 'officer' and $1 = any(x.site_ids) and x.id is distinct from $2 order by x.display_name", [s.site_id, s.person_id])).rows as { id: string; name: string; availability: string | null }[];
  const found = await checkPeopleNoted(db, people.map((x) => x.id), { siteId: s.site_id, start: s.starts_at, end: s.ends_at, breakMinutes: s.break_minutes, qualifications: s.qualifications, except: [id] }, rules(p));
  const rank = (list: Conflict[]) => (list.some((c) => c.blocking) ? 100 : list.length);
  return people.map((x) => ({ ...x, problems: found.get(x.id)?.conflicts ?? [], notes: found.get(x.id)?.notes ?? [] })).sort((a, b) => rank(a.problems) - rank(b.problems) || a.notes.length - b.notes.length);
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
  return (await db.query(`select h.id, x.display_name as name, s.name as site, h.status, case when s.licence_type = 'none' then 'not needed' else ${state("licence", "and i.title like 'SIA %' and (s.licence_type = '' or i.title = s.licence_type)")} end as licence, ${state("right-to-work")} as "rightToWork", ${state("screening")} as screening, case when s.induction_required then coalesce(${state("induction", "and i.site_id = h.site_id")}, 'none') else 'not needed' end as induction
    from shifts h join people x on x.id = h.person_id join sites s on s.id = h.site_id where h.starts_at < $2 and h.ends_at > $1 and h.status not in ('draft', 'cancelled', 'missed') and h.site_id = any($4::uuid[]) order by s.name, x.display_name`, [fromLondon(day, "00:00"), fromLondon(addDays(day, 1), "00:00"), day, p.siteIds])).rows;
});

const scan = action(z.object({ id: z.uuid(), checkpointId: z.uuid(), code: z.string().trim().max(200).default(""), method: z.enum(["tap", "typed", "qr", "nfc"]).default("tap"), answers: z.array(z.object({ q: z.string().max(300), yes: z.boolean() })).max(10).default([]), note: z.string().trim().max(1000).default(""), at: z.iso.datetime().optional() }), async (ctx, i) => {
  const { p, db } = ctx;
  if ((await db.query("select 1 from patrol_scans where id = $1", [i.id])).rowCount) return;
  const c = (await db.query("select title, site_id, data from items where id = $1 and kind = 'checkpoint' and status = 'active'", [i.checkpointId])).rows[0];
  if (!c || !p.siteIds.includes(c.site_id)) throw notFoundError("That checkpoint");
  if (c.data.code && String(c.data.code).trim().toLowerCase() !== i.code.toLowerCase()) throw new HttpError(409, "That code does not match this checkpoint");
  await db.query("insert into patrol_scans (id, organisation_id, checkpoint_id, site_id, person_id, scanned_at, answers, method) values ($1, $2, $3, $4, $5, $6, $7, $8)", [i.id, p.organisationId, i.checkpointId, c.site_id, p.id, acceptedTime(i.at, new Date()), JSON.stringify(i.answers), i.method]);
  const wrong = i.answers.filter((a) => !a.yes);
  if (wrong.length) { await createRecord(ctx, { id: randomUUID(), type: "form_submission", siteId: c.site_id, title: `Problem at ${c.title}`.slice(0, 160), body: [...wrong.map((a) => `${a.q} No.`), i.note].filter(Boolean).join("\n"), occurredAt: i.at }); await notify(db, p.organisationId, (await peopleCovering(db, c.site_id, ["supervisor"])).filter((x) => x !== p.id), { title: "A patrol found a problem", body: c.title, href: "/office/records?type=form_submission" });
    // With facilities management on, a failed check is a fault to fix, not just a note: it opens a P2 work order against the asset tagged at that checkpoint, if any.
    if (p.has("fm")) { const asset = c.data.assetTag ? (await db.query("select id from fm_assets where tag = $1 and site_id = $2", [String(c.data.assetTag).toUpperCase(), c.site_id])).rows[0]?.id ?? null : null; await raiseWorkOrder(db, p.organisationId, { siteId: c.site_id, assetId: asset, title: `Patrol fault at ${c.title}`, detail: [...wrong.map((a) => `${a.q} No.`), i.note].filter(Boolean).join("\n"), priority: "P2", source: "field_patrol", raisedBy: p.id }); } }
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
/** How often an officer at this site checks in, if everyone there works alone. */
export const siteLoneMinutes = async (db: PoolClient, siteId: string) => ((await db.query("select lone_minutes from sites where id = $1", [siteId])).rows[0]?.lone_minutes as number | null) ?? null;
/** Where the officer's phone measures its distance from. */
export const sitePlace = async (db: PoolClient, siteId: string) => (await db.query("select latitude as lat, longitude as lng from sites where id = $1 and latitude is not null and longitude is not null", [siteId])).rows[0] as { lat: number; lng: number } | undefined;
export const shiftActions = { "patrol.codes": codes, "shift.start": start, "shift.finish": finish, "shift.approve": approve, "shift.reviewStart": reviewStart, "patrol.scan": scan };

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

/** Half an hour after a shift should have ended, if nobody has booked off, the officer and the site's managers are told once. Their hours are not changed. */
export async function sweepUnfinishedShifts(db: PoolClient, org: string): Promise<number> {
  const { rows } = await db.query("update shifts set overrun_told_at = now() where status = 'on' and overrun_told_at is null and ends_at < now() - interval '30 minutes' returning id, site_id, person_id");
  for (const s of rows) {
    await writeAudit(db, org, null, "shift.not_finished", { type: "shift", id: s.id });
    await notify(db, org, [s.person_id], { title: "You are still booked on. Finish your shift if you have left.", href: "/field", urgent: true });
    await notify(db, org, (await peopleCovering(db, s.site_id, ["supervisor"])).filter((x) => x !== s.person_id), { title: "An officer has not booked off after their shift ended", href: "/office/shifts" });
  }
  return rows.length;
}

/** Fifteen minutes after a shift should have started, or after it was given to someone late, with nobody booked on, it is marked missed and the site's managers are told. */
export async function sweepMissedShifts(db: PoolClient, org: string): Promise<number> {
  const { rows } = await db.query("update shifts set status = 'missed' where status = 'scheduled' and greatest(starts_at, assigned_at) < now() - interval '15 minutes' returning id, site_id, person_id");
  for (const s of rows) {
    await writeAudit(db, org, null, "shift.missed", { type: "shift", id: s.id });
    await notify(db, org, await peopleCovering(db, s.site_id, ["controller", "supervisor"]), { title: s.person_id ? "Nobody has booked on for a shift" : "An open shift has started with nobody on it", href: "/control", urgent: true });
  }
  return rows.length;
}

/**
 * Once a patrol round's window is over (with its grace minutes), records whether it was done: enough different checkpoints at the site
 * scanned inside it. A missed window tells the control room, the site's supervisors and whoever was on shift there. Windows from before
 * the round existed, or more than six hours old, are never judged, so setting up a round never sends a flood of alerts.
 */
export async function sweepPatrolRounds(db: PoolClient, org: string): Promise<number> {
  const rounds = (await db.query("select i.id, i.site_id, i.title, i.data, i.created_at, s.name as site from items i join sites s on s.id = i.site_id where i.kind = 'patrol_round' and i.status = 'active' and s.active")).rows as { id: string; site_id: string; title: string; data: Record<string, unknown>; created_at: Date; site: string }[];
  let missed = 0;
  const now = new Date();
  for (const round of rounds) {
    const r = roundOf(round.data), since = new Date(Math.max(round.created_at.getTime(), now.getTime() - 6 * 3_600_000 - r.every * 60_000));
    const due = windows(r, since, now).filter((w) => w.start >= round.created_at && w.end.getTime() + r.grace * 60_000 <= now.getTime());
    if (!due.length) continue;
    const seen = new Set((await db.query("select starts_at from patrol_windows where round_id = $1 and starts_at >= $2", [round.id, due[0].start])).rows.map((x) => (x.starts_at as Date).getTime()));
    const points = (await db.query("select count(*)::int as n from items where kind = 'checkpoint' and status = 'active' and site_id = $1", [round.site_id])).rows[0].n as number;
    const needed = Math.min(points, Number(round.data.needed) > 0 ? Number(round.data.needed) : points);
    if (!needed) continue;
    for (const w of due.filter((x) => !seen.has(x.start.getTime()))) {
      const done = (await db.query("select count(distinct s.checkpoint_id)::int as n from patrol_scans s join items i on i.id = s.checkpoint_id and i.kind = 'checkpoint' where s.site_id = $1 and s.scanned_at >= $2 and s.scanned_at < $3", [round.site_id, w.start, new Date(w.end.getTime() + r.grace * 60_000)])).rows[0].n as number;
      const status = done >= needed ? "done" : "missed";
      const made = await db.query("insert into patrol_windows (round_id, site_id, starts_at, ends_at, needed, done, status) values ($1, $2, $3, $4, $5, $6, $7) on conflict do nothing returning id", [round.id, round.site_id, w.start, w.end, needed, done, status]);
      if (!made.rowCount || status === "done") continue;
      missed += 1;
      await writeAudit(db, org, null, "patrol.missed", { type: "item", id: round.id }, { from: w.start, to: w.end, needed, done });
      const onShift = (await db.query("select distinct person_id from shifts where site_id = $1 and person_id is not null and status in ('on', 'finished', 'approved') and starts_at < $3 and coalesce(finished_at, ends_at) > $2", [round.site_id, w.start, w.end])).rows.map((x) => x.person_id as string);
      const office = await peopleCovering(db, round.site_id, ["controller", "supervisor"]);
      await notify(db, org, [...new Set([...office, ...onShift])], { title: `Patrol missed at ${round.site}: ${round.title}, ${timeText(w.start)} to ${timeText(w.end)}`, body: `${done} of ${needed} checkpoints were scanned.`, href: "/office/patrols", urgent: true });
    }
  }
  return missed;
}

export type RoundView = { id: string; name: string; siteId: string; site: string; every: string; hours: string; now: { start: Date; end: Date; running: boolean; done: number; needed: number } | null; windows: { start: Date; end: Date; done: number; needed: number; status: "done" | "missed" }[] };
/** Patrol rounds at the sites this person covers: the window due now with progress so far, and the judged windows of the last `days` days. */
export const patrolBoard = (p: Principal, days = 7) => inTenant(p, async ({ db }): Promise<RoundView[]> => {
  const rounds = (await db.query("select i.id, i.title, i.site_id, s.name as site, i.data from items i join sites s on s.id = i.site_id where i.kind = 'patrol_round' and i.status = 'active' and i.site_id = any($1::uuid[]) order by s.name, i.title", [p.siteIds])).rows as { id: string; title: string; site_id: string; site: string; data: Record<string, unknown> }[];
  const out: RoundView[] = [], now = new Date();
  for (const x of rounds) {
    const r = roundOf(x.data), c = current(r, now);
    const points = (await db.query("select count(*)::int as n from items where kind = 'checkpoint' and status = 'active' and site_id = $1", [x.site_id])).rows[0].n as number;
    const needed = Math.min(points, Number(x.data.needed) > 0 ? Number(x.data.needed) : points);
    const done = c?.running ? ((await db.query("select count(distinct s.checkpoint_id)::int as n from patrol_scans s join items i on i.id = s.checkpoint_id and i.kind = 'checkpoint' where s.site_id = $1 and s.scanned_at >= $2", [x.site_id, c.start])).rows[0].n as number) : 0;
    const past = (await db.query("select starts_at, ends_at, done, needed, status from patrol_windows where round_id = $1 and starts_at > now() - make_interval(days => $2) order by starts_at desc", [x.id, days])).rows;
    out.push({ id: x.id, name: x.title, siteId: x.site_id, site: x.site, every: String(x.data.every ?? ""), hours: r.from === r.to ? "all day" : `${r.from} to ${r.to}`, now: c ? { ...c, done, needed } : null, windows: past.map((w) => ({ start: w.starts_at, end: w.ends_at, done: w.done, needed: w.needed, status: w.status })) });
  }
  return out;
});
