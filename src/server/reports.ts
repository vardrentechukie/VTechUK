import "server-only";
import { priceBillableShift } from "@/domain/invoice";
import type { PoolClient } from "pg";
import { z } from "zod";
import { amountForMinutes, percentOfMultiplier, pickRate, poundsToPence, type RateRecord } from "@/domain/pay-calc";
import { bankHolidays, type Region } from "@/domain/bank-holidays";
import { premiumMinutes, type PremiumRules } from "@/domain/premiums";
import { incidentKinds, worth, type IncidentDetails, type IncidentKind } from "@/domain/incident";
import { typeDef } from "@/domain/record-input";
import { toCsv } from "@/domain/csv-out";
import { addDays, fromLondon, localParts } from "@/domain/time";
import { action, inTenant } from "./action";
import { HttpError, notFoundError, refuse } from "./errors";
import { notify, peopleCovering } from "./notify";
import { need, type Principal } from "./principal";
import { visible } from "./records";

export type SiteReport = { site: string; from: string; to: string; shifts: number; missedShifts: number; hoursMinutes: number; patrolVisits: number; checkpoints: number; checksMade: number; checksMissed: number; incidents: { type: string; count: number }[]; list: { reference: string; when: string; title: string; status: string }[] };
const span = (from: string, to: string) => [fromLondon(from, "00:00"), fromLondon(addDays(to, 1), "00:00")] as const;

/** What a client may see about their site: counts, and the titles of approved incidents. No names, no medical or intelligence records. */
export async function siteReport(db: PoolClient, siteId: string, from: string, to: string): Promise<SiteReport> {
  const [a, b] = span(from, to);
  const one = async (sql: string) => (await db.query(sql, [siteId, a, b])).rows[0];
  const site = (await db.query("select name from sites where id = $1", [siteId])).rows[0];
  if (!site) throw new HttpError(400, "Choose a site");
  const shifts = await one("select count(*) filter (where status not in ('draft', 'cancelled'))::int as n, count(*) filter (where status = 'missed')::int as missed, coalesce(sum(worked_minutes), 0)::int as minutes from shifts where site_id = $1 and starts_at >= $2 and starts_at < $3");
  const patrol = await one("select count(*)::int as n, count(distinct checkpoint_id)::int as points from patrol_scans where site_id = $1 and scanned_at >= $2 and scanned_at < $3");
  const checks = await one("select count(*) filter (where a.action = 'lone_worker.checked_in')::int as made, count(*) filter (where a.action = 'lone_worker.overdue')::int as missed from audit_events a join records r on r.id = a.target_id where r.site_id = $1 and a.created_at >= $2 and a.created_at < $3");
  const types = (await db.query("select type, count(*)::int as n from records where site_id = $1 and occurred_at >= $2 and occurred_at < $3 and sensitivity = 'standard' and type in ('incident', 'occurrence', 'form_submission', 'assistance_request') and status not in ('draft', 'rejected') group by type order by n desc", [siteId, a, b])).rows;
  const list = (await db.query("select reference, occurred_at, title, status from records where site_id = $1 and occurred_at >= $2 and occurred_at < $3 and type = 'incident' and sensitivity = 'standard' and status in ('approved', 'locked', 'archived') order by occurred_at limit 500", [siteId, a, b])).rows;
  return { site: site.name, from, to, shifts: shifts.n, missedShifts: shifts.missed, hoursMinutes: shifts.minutes, patrolVisits: patrol.n, checkpoints: patrol.points, checksMade: checks.made, checksMissed: checks.missed,
    incidents: types.map((t) => ({ type: typeDef(t.type).plural, count: t.n })), list: list.map((r) => ({ reference: r.reference, when: r.occurred_at.toISOString(), title: r.title, status: r.status })) };
}

export type Overview = { byKind: { kind: IncidentKind | null; n: number }[]; takenPence: number | null; recoveredPence: number | null; bySite: { site: string; incidents: number; overdue: number; minutes: number }[]; byDay: { day: string; incidents: number }[]; reviewHours: number | null; responseSeconds: number | null };
export const overview = (p: Principal, from: string, to: string) => inTenant(p, async ({ db }): Promise<Overview> => {
  need(p, "reports.read");
  const [a, b] = span(from, to);
  const bySite = (await db.query(`select s.name as site,
      (select count(*)::int from records r where r.site_id = s.id and r.type = 'incident' and r.occurred_at >= $1 and r.occurred_at < $2) as incidents,
      (select count(*)::int from audit_events x join records r on r.id = x.target_id where r.site_id = s.id and x.action = 'lone_worker.overdue' and x.created_at >= $1 and x.created_at < $2) as overdue,
      (select coalesce(sum(worked_minutes), 0)::int from shifts h where h.site_id = s.id and h.starts_at >= $1 and h.starts_at < $2) as minutes
    from sites s where s.id = any($3::uuid[]) order by incidents desc, s.name`, [a, b, p.siteIds])).rows;
  const byDay = (await db.query(`select to_char(d, 'YYYY-MM-DD') as day, (select count(*)::int from records r where r.type = 'incident' and r.site_id = any($3::uuid[]) and (r.occurred_at at time zone 'Europe/London')::date = d::date) as incidents from generate_series($1::date, $2::date, interval '1 day') d`, [from, to, p.siteIds])).rows;
  const review = (await db.query(`select round(avg(extract(epoch from v.created_at - r.created_at)) / 3600, 1)::float as h from records r join record_versions v on v.record_id = r.id and v.status = 'approved' where r.type = 'incident' and r.site_id = any($3::uuid[]) and r.created_at >= $1 and r.created_at < $2 and v.version = (select min(version) from record_versions w where w.record_id = r.id and w.status = 'approved')`, [a, b, p.siteIds])).rows[0];
  const answer = (await db.query("select avg(extract(epoch from acknowledged_at - created_at))::float as s from records where type = 'assistance_request' and acknowledged_at is not null and created_at >= $1 and created_at < $2 and site_id = any($3::uuid[])", [a, b, p.siteIds])).rows[0];
  const mine = "r.type = 'incident' and r.status not in ('draft') and r.site_id = any($3::uuid[]) and r.occurred_at >= $1 and r.occurred_at < $2";
  const byKind = (await db.query(`select r.data->'details'->>'kind' as kind, count(*)::int as n from records r where ${mine} group by 1 order by n desc, 1`, [a, b, p.siteIds])).rows;
  const loss = (await db.query(`select (sum((i->>'pence')::bigint * (i->>'quantity')::int) filter (where i->>'outcome' = 'taken'))::float8 as taken, (sum((i->>'pence')::bigint * (i->>'quantity')::int) filter (where i->>'outcome' = 'recovered'))::float8 as back from records r cross join lateral jsonb_array_elements(r.data->'details'->'items') i where ${mine}`, [a, b, p.siteIds])).rows[0];
  return { byKind, takenPence: loss.taken, recoveredPence: loss.back, bySite, byDay, reviewHours: review.h, responseSeconds: answer.s };
});

export type Delivery = { site: string; siteId: string; client: string; contracted: number; planned: number; delivered: number; filled: number | null; fillTarget: number | null; visits: number; visitTarget: number | null; chargePence: number | null };
/** What each contract asked for against what was delivered. Contracted hours are counted only for the days the contract was running. */
export const delivery = (p: Principal, from: string, to: string) => inTenant(p, async ({ db }): Promise<Delivery[]> => {
  need(p, "clients.manage", "clients");
  const [a, b] = span(from, to);
  const contracts = (await db.query("select i.site_id, s.name as site, i.data, to_char(i.expires_on, 'YYYY-MM-DD') as ends from items i join sites s on s.id = i.site_id where i.kind = 'contract' and i.status = 'active' and i.site_id = any($1::uuid[]) order by s.name", [p.siteIds])).rows as { site_id: string; site: string; data: Record<string, string | number>; ends: string | null }[];
  const out: Delivery[] = [];
  for (const siteId of new Set(contracts.map((c) => c.site_id))) {
    const own = contracts.filter((c) => c.site_id === siteId).map((c) => { const first = String(c.data.startsOn) > from ? String(c.data.startsOn) : from, last = c.ends && c.ends < to ? c.ends : to; return { ...c, days: Math.max(0, (Date.parse(last) - Date.parse(first)) / 86_400_000 + 1) }; }).filter((c) => c.days);
    if (!own.length) continue;
    const weekly = (key: string) => own.reduce((n, c) => n + (Number(c.data[key] ?? 0) * c.days) / 7, 0), one = own.length === 1 ? own[0].data : null;
    const w = (await db.query("select coalesce(sum(extract(epoch from ends_at - starts_at) / 60 - break_minutes) filter (where status not in ('draft', 'cancelled')), 0)::int as planned, coalesce(sum(worked_minutes) filter (where status in ('finished', 'approved', 'paid')), 0)::int as done, count(*) filter (where status in ('on', 'finished', 'approved', 'paid'))::int as filled, count(*) filter (where status not in ('draft', 'cancelled') and starts_at < now())::int as due from shifts where site_id = $1 and starts_at >= $2 and starts_at < $3", [siteId, a, b])).rows[0];
    const visits = (await db.query("select count(*)::int as n from patrol_scans where site_id = $1 and scanned_at >= $2 and scanned_at < $3", [siteId, a, b])).rows[0].n;
    out.push({ site: own[0].site, siteId, client: [...new Set(own.map((c) => String(c.data.client)))].join(", "), contracted: Math.round(weekly("weeklyHours") * 60), planned: w.planned, delivered: w.done, filled: w.due ? Math.floor((Math.min(w.filled, w.due) / w.due) * 1000) / 10 : null, fillTarget: one?.fillTarget ? Number(one.fillTarget) : null, visits, visitTarget: weekly("patrolTarget") ? Math.round(weekly("patrolTarget")) : null, chargePence: one?.chargeRate ? amountForMinutes(w.done, poundsToPence(String(one.chargeRate), "Charge rate")) : null });
  }
  return out;
});

export type Schedule = { id: string; site: string; recipient: string; recipient_email: string; every: string; next_on: string; created_by: string; who: string };
export const listSchedules = (p: Principal) => inTenant(p, async ({ db }) => { need(p, "reports.read"); return (await db.query<Schedule>("select r.id, s.name as site, r.recipient, r.recipient_email, r.every, to_char(r.next_on, 'YYYY-MM-DD') as next_on, r.created_by, x.display_name as who from report_schedules r join sites s on s.id = r.site_id join people x on x.id = r.created_by where r.active and r.site_id = any($1::uuid[]) order by r.next_on, s.name", [p.siteIds])).rows; });
const nextAfter = (day: string, every: string) => (every === "week" ? addDays(day, ((8 - new Date(day).getUTCDay()) % 7) || 7) : addDays(`${addDays(`${day.slice(0, 7)}-01`, 32).slice(0, 7)}-01`, 0));
const schedule = action(z.object({ siteId: z.uuid(), recipient: z.string().trim().min(3, "Say who it is for").max(200), recipientEmail: z.email("Enter their email address").transform((e) => e.toLowerCase()), every: z.enum(["week", "month"]) }), async ({ p, db, audit }, i) => {
  need(p, "reports.read");
  if (!p.siteIds.includes(i.siteId)) throw refuse("You are not assigned to that site");
  const { rows } = await db.query("insert into report_schedules (organisation_id, site_id, recipient, recipient_email, every, next_on, created_by) values ($1, $2, $3, $4, $5, $6, $7) returning id", [p.organisationId, i.siteId, i.recipient, i.recipientEmail, i.every, nextAfter(localParts(new Date()).date, i.every), p.id]);
  await audit("report.scheduled", { type: "site", id: i.siteId }, { every: i.every, recipient: i.recipientEmail });
  return { id: rows[0].id };
});
const unschedule = action(z.object({ id: z.uuid() }), async ({ p, db, audit }, { id }) => {
  need(p, "reports.read");
  const done = await db.query("update report_schedules set active = false where id = $1 and site_id = any($2::uuid[])", [id, p.siteIds]);
  if (!done.rowCount) throw notFoundError("That schedule");
  await audit("report.unscheduled", { type: "report_schedule", id });
});
export const reportActions = { "report.schedule": schedule, "report.unschedule": unschedule };
/** Each morning: prepares the reports that are due and asks for approval. Nothing is ever sent to a client without a person agreeing it. */
export async function prepareReports(db: PoolClient, org: string, today = localParts(new Date()).date): Promise<number> {
  const due = (await db.query("select r.*, to_char(r.next_on, 'YYYY-MM-DD') as day, x.active as here from report_schedules r join people x on x.id = r.created_by where r.active and r.next_on <= $1 for update of r", [today])).rows;
  let made = 0;
  for (const r of due) {
    if (!r.here) { await db.query("update report_schedules set active = false where id = $1", [r.id]); await notify(db, org, await peopleCovering(db, null, ["administrator"]), { title: "A client report has stopped: the person who set it up has left", href: "/office/reports" }); continue; }
    const to = addDays(r.day, -1), from = r.every === "week" ? addDays(r.day, -7) : `${to.slice(0, 7)}-01`, report = await siteReport(db, r.site_id, from, to);
    await db.query("insert into shares (organisation_id, kind, target_id, label, snapshot, recipient, recipient_email, reason, days, requested_by) values ($1, 'site_report', $2, $3, $4, $5, $6, $7, 14, $8)", [org, r.site_id, `${report.site}: ${from} to ${to}`, JSON.stringify(report), r.recipient, r.recipient_email, `Regular report, every ${r.every}`, r.created_by]);
    await db.query("update report_schedules set next_on = $2 where id = $1", [r.id, nextAfter(today, r.every)]);
    await notify(db, org, (await peopleCovering(db, r.site_id, ["administrator", "supervisor"])).filter((x) => x !== r.created_by), { title: "A client report is ready to approve", href: "/office/sharing" });
    made += 1;
  }
  return made;
}

/** The parts of an incident that a spreadsheet can use. The people involved are left out on purpose. */
const sorted = (d: IncidentDetails | null) => { if (!d) return ["", "", "", "", ""]; const taken = worth(d.items, "taken"), back = worth(d.items, "recovered"); return [incidentKinds[d.kind], d.place, taken === null ? "" : taken / 100, back === null ? "" : back / 100, d.policeRef]; };
/** Spreadsheet exports. Each one is recorded, because it takes data out of the platform's control. */
export const exportCsv = (p: Principal, what: string, from: string, to: string) => inTenant(p, async ({ db, audit }): Promise<string> => {
  need(p, what === "audit" ? "admin.manage" : what === "rota" ? "workforce.manage" : "reports.read");
  const [a, b] = span(from, to);
  let csv: string;
  if (what === "records") {
    const v = visible(p, 3);
    const { rows } = await db.query(`select r.reference, r.type, r.title, r.status, r.priority, s.name as site, x.display_name as author, r.occurred_at, r.version, r.data->'details' as details from records r join people x on x.id = r.author_id left join sites s on s.id = r.site_id where r.occurred_at >= $1 and r.occurred_at < $2 and ${v.sql} order by r.occurred_at`, [a, b, ...v.params]);
    csv = toCsv(["Reference", "Type", "Title", "Status", "Priority", "Site", "Author", "Occurred at", "Version", "Kind", "Exact place", "Value taken", "Value recovered", "Police reference"], rows.map((r) => [r.reference, typeDef(r.type).label, r.title, r.status, r.priority, r.site, r.author, r.occurred_at, r.version, ...sorted(r.details)]));
  } else if (what === "hours") {
    const { rows } = await db.query("select x.display_name as who, s.name as site, h.* from shifts h join people x on x.id = h.person_id join sites s on s.id = h.site_id where h.status <> 'draft' and h.starts_at >= $1 and h.starts_at < $2 and h.site_id = any($3::uuid[]) order by h.starts_at", [a, b, p.siteIds]);
    csv = toCsv(["Person", "Site", "Planned start", "Planned end", "Started", "Finished", "Worked minutes", "Overtime", "Status"], rows.map((r) => [r.who, r.site, r.starts_at, r.ends_at, r.started_at, r.finished_at, r.worked_minutes, r.overtime ? "Yes" : "No", r.status]));
  } else if (what === "rota") {
    const { rows } = await db.query("select coalesce(x.display_name, 'Open shift') as who, coalesce(x.employee_no, '') as number, coalesce(x.team, '') as team, s.name as site, a.status as answer, h.* from shifts h left join people x on x.id = h.person_id join sites s on s.id = h.site_id left join shift_assignments a on a.shift_id = h.id and a.status in ('assigned', 'accepted') where h.starts_at >= $1 and h.starts_at < $2 and h.site_id = any($3::uuid[]) order by h.starts_at, s.name, x.display_name", [a, b, p.siteIds]);
    csv = toCsv(["Person", "Payroll number", "Team", "Site", "Date", "Start", "End", "Unpaid break (minutes)", "Paid hours", "Type", "Role", "Overtime", "Status", "Confirmed"], rows.map((r) => { const s = localParts(r.starts_at), e = localParts(r.ends_at); return [r.who, r.number, r.team, r.site, s.date, s.time, e.time, r.break_minutes, Math.round(((r.ends_at - r.starts_at) / 60_000 - r.break_minutes) / 0.6) / 100, r.kind, r.role, r.overtime ? "Yes" : "No", r.status, r.answer === "accepted" ? "Yes" : "No"]; }));
  } else if (what === "audit") {
    const { rows } = await db.query("select a.created_at, x.display_name as who, a.action, a.target_type, a.target_id, a.detail from audit_events a left join people x on x.id = a.actor_id where a.created_at >= $1 and a.created_at < $2 order by a.id", [a, b]);
    csv = toCsv(["When", "Who", "Action", "On", "Id", "Detail"], rows.map((r) => [r.created_at, r.who ?? "System", r.action, r.target_type, r.target_id, JSON.stringify(r.detail)]));
  } else throw new HttpError(400, "Choose what to export");
  await audit("report.exported", undefined, { what, from, to });
  return csv;
});

export type Profit = {
  site: string; siteId: string; client: string; contractId: string; contracted: number; delivered: number; invoiced: number;
  chargePence: number | null; payPence: number; costPence: number; marginPence: number | null; marginPercent: number | null; unpriced: number; costCentre?: string;
};
/**
 * Whether each contract makes money: hours delivered at the contract's charge rate, against what those hours cost in pay. Pay is worked out the
 * way the pay run does it (the person's rate on the day, overtime and night, weekend and bank holiday rates), then the employer costs set in
 * Settings are added. Shifts are counted once they are finished, whether or not the hours have been approved yet.
 */
export const profitability = (p: Principal, from: string, to: string) => inTenant(p, async ({ db }): Promise<{ rows: Profit[]; onCost: number; overlapping: number }> => {
  need(p, "clients.manage", "clients");
  need(p, "payroll.manage", "payroll");
  const [a, b] = span(from, to), onCost = Number(p.settings.onCostPercent ?? 0);
  const contracts = (await db.query("select i.id, i.site_id, s.name as site, i.data, to_char(i.expires_on, 'YYYY-MM-DD') as ends from items i join sites s on s.id = i.site_id where i.kind = 'contract' and i.status = 'active' and i.site_id = any($1::uuid[]) order by s.name, i.data->>'client'", [p.siteIds])).rows as { id: string; site_id: string; site: string; data: Record<string, string | number>; ends: string | null }[];
  if (!contracts.length) return { rows: [], onCost, overlapping: 0 };
  const shifts = (await db.query(`select h.id, h.site_id, h.person_id, h.worked_minutes as minutes, h.overtime, h.starts_at, coalesce(greatest(h.started_at, h.starts_at), h.starts_at) as began, coalesce(h.finished_at, h.ends_at) as ended,
      exists (select 1 from invoice_shifts x join invoices v on v.id = x.invoice_id where x.shift_id = h.id and v.status in ('draft', 'issued', 'paid')) as invoiced
    from shifts h where h.status in ('finished', 'approved', 'paid') and h.worked_minutes > 0 and h.site_id = any($1::uuid[]) and h.starts_at >= $2 and h.starts_at < $3`, [[...new Set(contracts.map((c) => c.site_id))], a, b])).rows as { id: string; site_id: string; person_id: string; minutes: number; overtime: boolean; starts_at: Date; began: Date; ended: Date; invoiced: boolean }[];
  const rates: RateRecord[] = (await db.query("select id, reference, scope, person_id, job_title, site_id, hourly_pence, overtime_multiplier, night_multiplier, weekend_multiplier, holiday_multiplier, to_char(starts_on, 'YYYY-MM-DD') as day, active from pay_rates")).rows.map((r) => ({ id: r.id, reference: r.reference, scope: r.scope, employeeId: r.person_id, role: r.job_title, siteId: r.site_id, hourly: r.hourly_pence / 100, overtimeMultiplier: r.overtime_multiplier, premiums: { night: r.night_multiplier, weekend: r.weekend_multiplier, holiday: r.holiday_multiplier }, from: r.day, status: r.active ? "active" : "inactive" }));
  const people = new Map((await db.query("select id, job_title from people")).rows.map((r) => [r.id as string, (r.job_title as string) || null]));
  const region = (p.settings.region ?? "england-and-wales") as Region, years = [Number(from.slice(0, 4)), Number(to.slice(0, 4))];
  const rules: PremiumRules = { nightFrom: String(p.settings.nightFrom ?? "23:00"), nightTo: String(p.settings.nightTo ?? "06:00"), holidays: new Set([...years.flatMap((y) => [...bankHolidays(y, region), ...bankHolidays(y + 1, region)]), ...((p.settings.extraHolidays as string[] | undefined) ?? [])]) };
  const live = (c: (typeof contracts)[number], day: string) => String(c.data.startsOn) <= day && (!c.ends || c.ends >= day);
  const rows = new Map<string, Profit>();
  for (const c of contracts) {
    const first = String(c.data.startsOn) > from ? String(c.data.startsOn) : from, last = c.ends && c.ends < to ? c.ends : to, days = Math.max(0, (Date.parse(last) - Date.parse(first)) / 86_400_000 + 1);
    if (!days) continue;
    rows.set(c.id, { site: c.site, siteId: c.site_id, client: String(c.data.client ?? ""), contractId: c.id, contracted: Math.round((Number(c.data.weeklyHours ?? 0) * days * 60) / 7), delivered: 0, invoiced: 0, chargePence: c.data.chargeRate ? 0 : null, payPence: 0, costPence: 0, marginPence: null, marginPercent: null, unpriced: 0 });
  }
  const charge = (await db.query("select lower(c.title) as client, r.site_id, r.hourly_pence, r.night_multiplier as night, r.weekend_multiplier as weekend, r.holiday_multiplier as holiday, r.overtime_multiplier as overtime, to_char(r.starts_on, 'YYYY-MM-DD') as starts_on from charge_rates r join items c on c.id = r.client_id where r.active order by (r.site_id is null), r.starts_on desc")).rows;
  const centres = new Map((await db.query("select id, cost_centre from sites")).rows.map((x) => [x.id as string, x.cost_centre as string]));
  for (const r of rows.values()) r.costCentre = centres.get(r.siteId) ?? "";
  let overlapping = 0;
  for (const h of shifts) {
    const day = localParts(h.starts_at).date, fits = contracts.filter((c) => c.site_id === h.site_id && live(c, day) && rows.has(c.id));
    if (fits.length !== 1) { if (fits.length > 1) overlapping += 1; continue; }
    const r = rows.get(fits[0].id)!, c = fits[0];
    r.delivered += h.minutes; if (h.invoiced) r.invoiced += h.minutes;
    // A charge rate for this client is used first, with its enhancements; otherwise the contract's own rate.
    const cr = charge.find((x) => x.client === String(c.data.client ?? "").toLowerCase() && (x.site_id === h.site_id || !x.site_id) && x.starts_on <= day);
    if (cr) { const prem = premiumMinutes(h.began, h.ended, h.minutes, { night: percentOfMultiplier(cr.night), weekend: percentOfMultiplier(cr.weekend), holiday: percentOfMultiplier(cr.holiday) }, rules), by = (l: string) => prem.find((x) => x.label.toLowerCase().includes(l))?.minutes ?? 0;
      r.chargePence = (r.chargePence ?? 0) + priceBillableShift({ minutes: h.minutes, overtime: h.overtime ? h.minutes : 0, holiday: by("holiday"), night: by("night"), weekend: by("weekend") }, { hourlyPence: cr.hourly_pence, nightPercent: percentOfMultiplier(cr.night), weekendPercent: percentOfMultiplier(cr.weekend), holidayPercent: percentOfMultiplier(cr.holiday), overtimePercent: percentOfMultiplier(cr.overtime), calloutFlatPence: 0 }).pence; }
    else if (r.chargePence !== null) r.chargePence += amountForMinutes(h.minutes, poundsToPence(String(c.data.chargeRate), "Charge rate"));
    const rate = pickRate(rates, { id: h.person_id, jobTitle: people.get(h.person_id) ?? null }, day, h.site_id);
    if (!rate) { r.unpriced += 1; continue; }
    let pay = amountForMinutes(h.minutes, rate.ratePence, h.overtime ? rate.overtimePercent ?? 100 : 100);
    if (!h.overtime) for (const x of premiumMinutes(h.began, h.ended, h.minutes, rate.premiums, rules)) pay += amountForMinutes(x.minutes, rate.ratePence, x.percent) - amountForMinutes(x.minutes, rate.ratePence);
    r.payPence += pay;
  }
  const out = [...rows.values()].filter((r) => r.contracted || r.delivered).map((r) => {
    const costPence = Math.round(r.payPence * (1 + onCost / 100)), marginPence = r.chargePence === null ? null : r.chargePence - costPence;
    return { ...r, costPence, marginPence, marginPercent: marginPence === null || !r.chargePence ? null : Math.round((marginPence / r.chargePence) * 1000) / 10 };
  });
  return { rows: out, onCost, overlapping };
});
