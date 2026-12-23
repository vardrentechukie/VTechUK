import "server-only";
import type { PoolClient } from "pg";
import { typeDef } from "@/domain/record-input";
import { toCsv } from "@/domain/csv-out";
import { addDays, fromLondon } from "@/domain/time";
import { inTenant } from "./action";
import { HttpError } from "./errors";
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
  const shifts = await one("select count(*) filter (where status <> 'cancelled')::int as n, count(*) filter (where status = 'missed')::int as missed, coalesce(sum(worked_minutes), 0)::int as minutes from shifts where site_id = $1 and starts_at >= $2 and starts_at < $3");
  const patrol = await one("select count(*)::int as n, count(distinct checkpoint_id)::int as points from patrol_scans where site_id = $1 and scanned_at >= $2 and scanned_at < $3");
  const checks = await one("select count(*) filter (where a.action = 'lone_worker.checked_in')::int as made, count(*) filter (where a.action = 'lone_worker.overdue')::int as missed from audit_events a join records r on r.id = a.target_id where r.site_id = $1 and a.created_at >= $2 and a.created_at < $3");
  const types = (await db.query("select type, count(*)::int as n from records where site_id = $1 and occurred_at >= $2 and occurred_at < $3 and sensitivity = 'standard' and type in ('incident', 'occurrence', 'form_submission', 'assistance_request') and status not in ('draft', 'rejected') group by type order by n desc", [siteId, a, b])).rows;
  const list = (await db.query("select reference, occurred_at, title, status from records where site_id = $1 and occurred_at >= $2 and occurred_at < $3 and type = 'incident' and sensitivity = 'standard' and status in ('approved', 'locked', 'archived') order by occurred_at limit 500", [siteId, a, b])).rows;
  return { site: site.name, from, to, shifts: shifts.n, missedShifts: shifts.missed, hoursMinutes: shifts.minutes, patrolVisits: patrol.n, checkpoints: patrol.points, checksMade: checks.made, checksMissed: checks.missed,
    incidents: types.map((t) => ({ type: typeDef(t.type).plural, count: t.n })), list: list.map((r) => ({ reference: r.reference, when: r.occurred_at.toISOString(), title: r.title, status: r.status })) };
}

export type Overview = { bySite: { site: string; incidents: number; overdue: number; minutes: number }[]; byDay: { day: string; incidents: number }[]; reviewHours: number | null; responseSeconds: number | null };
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
  return { bySite, byDay, reviewHours: review.h, responseSeconds: answer.s };
});

/** Spreadsheet exports. Each one is recorded, because it takes data out of the platform's control. */
export const exportCsv = (p: Principal, what: string, from: string, to: string) => inTenant(p, async ({ db, audit }): Promise<string> => {
  need(p, what === "audit" ? "admin.manage" : "reports.read");
  const [a, b] = span(from, to);
  let csv: string;
  if (what === "records") {
    const v = visible(p, 3);
    const { rows } = await db.query(`select r.reference, r.type, r.title, r.status, r.priority, s.name as site, x.display_name as author, r.occurred_at, r.version from records r join people x on x.id = r.author_id left join sites s on s.id = r.site_id where r.occurred_at >= $1 and r.occurred_at < $2 and ${v.sql} order by r.occurred_at`, [a, b, ...v.params]);
    csv = toCsv(["Reference", "Type", "Title", "Status", "Priority", "Site", "Author", "Occurred at", "Version"], rows.map((r) => [r.reference, typeDef(r.type).label, r.title, r.status, r.priority, r.site, r.author, r.occurred_at, r.version]));
  } else if (what === "hours") {
    const { rows } = await db.query("select x.display_name as who, s.name as site, h.* from shifts h join people x on x.id = h.person_id join sites s on s.id = h.site_id where h.starts_at >= $1 and h.starts_at < $2 and h.site_id = any($3::uuid[]) order by h.starts_at", [a, b, p.siteIds]);
    csv = toCsv(["Person", "Site", "Planned start", "Planned end", "Started", "Finished", "Worked minutes", "Overtime", "Status"], rows.map((r) => [r.who, r.site, r.starts_at, r.ends_at, r.started_at, r.finished_at, r.worked_minutes, r.overtime ? "Yes" : "No", r.status]));
  } else if (what === "audit") {
    const { rows } = await db.query("select a.created_at, x.display_name as who, a.action, a.target_type, a.target_id, a.detail from audit_events a left join people x on x.id = a.actor_id where a.created_at >= $1 and a.created_at < $2 order by a.id", [a, b]);
    csv = toCsv(["When", "Who", "Action", "On", "Id", "Detail"], rows.map((r) => [r.created_at, r.who ?? "System", r.action, r.target_type, r.target_id, JSON.stringify(r.detail)]));
  } else throw new HttpError(400, "Choose what to export");
  await audit("report.exported", undefined, { what, from, to });
  return csv;
});
