import type { Metadata } from "next";
import { addDays, fromLondon, localParts, timeText } from "@/domain/time";
import { Live } from "@/components/live";
import { SearchBox } from "@/components/chrome";
import { readFilter, RecordFeed, RecordFilters, type Query } from "@/components/record-feed";
import { Empty, Panel, State } from "@/components/ui";
import { DeskHome, type Away, type Joining } from "@/components/desk-home";
import { mondayOf } from "@/domain/roster";
import { inTenant } from "@/server/action";
import { setupHidden, setupSteps } from "@/server/import";
import { signedIn } from "@/server/principal";
import { besides, findRecords } from "@/server/records";
import { findShifts } from "@/server/shifts";
export const metadata: Metadata = { title: "Home" };
const step = 25;
export default async function Feed({ searchParams }: { searchParams: Promise<Query> }) {
  const p = await signedIn(), q = await searchParams, f = readFilter(p, q), now = new Date(), { date: day, time } = localParts(now), wanted = Math.min(Math.max(Number(q.n) || step, step), 200);
  const d = await inTenant(p, async ({ db }) => ({
    rows: await findRecords(db, p, { ...f, limit: wanted + 1 }), alerts: await findRecords(db, p, { types: ["lone_worker_check", "assistance_request"], statuses: ["active", "overdue"] }),
    waiting: p.can("record.review") ? (await findRecords(db, p, { statuses: ["pending"] })).filter((r) => r.author_id !== p.id && r.type !== "handover") : [],
    incidents: (await findRecords(db, p, { types: ["incident"], statuses: ["pending", "active", "overdue", "rejected"] })).length,
    shifts: (await findShifts(db, p, { from: fromLondon(day, "00:00"), to: fromLondon(addDays(day, 1), "00:00") })).filter((s) => s.status !== "cancelled"),
    // Leave and absence over this week and next, and people being taken on, for the people this person covers.
    away: p.has("people") && p.can("workforce.manage") ? (await db.query(`select i.id, i.kind, i.status, i.person_id, x.display_name as name, x.job_title, coalesce(i.data->>'leaveType', i.data->>'absenceType', '') as type, i.data->>'startDate' as starts, coalesce(nullif(i.data->>'endDate', ''), i.data->>'startDate') as ends
      from items i join people x on x.id = i.person_id where i.kind in ('leave', 'absence') and i.status in ('submitted', 'approved', 'paid', 'active') and x.active and i.data->>'startDate' <= $2 and coalesce(nullif(i.data->>'endDate', ''), i.data->>'startDate') >= $1
      and ($3 or x.site_ids && $4::uuid[]) order by x.display_name limit 200`, [mondayOf(day), addDays(mondayOf(day), 13), p.role === "administrator", p.siteIds])).rows as Away[] : [],
    joining: p.has("people") && p.can("workforce.manage") ? (await db.query(`select x.id, x.display_name as name, x.job_title, count(i.id)::int as total, count(i.id) filter (where i.status = 'done')::int as done
      from people x left join items i on i.person_id = x.id and i.kind = 'onboarding' where x.stage = 'onboarding' and ($1 or x.site_ids && $2::uuid[] or x.site_ids = '{}') group by x.id order by x.stage_at desc limit 4`, [p.role === "administrator", p.siteIds])).rows as Joining[] : [],
  }));
  const steps = p.can("admin.manage") && !setupHidden(p) ? await setupSteps(p) : [];
  const review = d.waiting.length, rows = d.rows.slice(0, wanted), filtered = f.on || Boolean(q.n), beside = await besides(p, rows), help = d.alerts.filter((r) => r.type === "assistance_request").length, late = d.alerts.filter((r) => r.type === "lone_worker_check" && (r.status === "overdue" || r.due_at! < now)).length;
  const more = new URLSearchParams(Object.entries(q).flatMap(([k, v]) => (k === "n" || v === undefined ? [] : (Array.isArray(v) ? v : [v]).map((x) => [k, x] as [string, string])))); more.set("n", String(wanted + step));
  return <><Live topics={["records", "shifts", "notifications"]} />
    <header className="head"><div><h1>{time < "12:00" ? "Good morning" : time < "18:00" ? "Good afternoon" : "Good evening"}, {p.name.split(" ")[0]}</h1><p>Here is the latest from {p.sites.length === 1 ? p.sites[0].name : p.role === "administrator" ? "every site" : "your sites"}.</p></div></header>
    {!filtered && <div className="page deskonly-block"><DeskHome now={now} today={day} first={p.name.split(" ")[0]} theo={p.can("theo.use") && p.has("theo")} away={d.away} joining={d.joining} live={p.can("live.read")} review={review} shifts={d.shifts} alerts={d.alerts} waiting={d.waiting} latest={rows} incidents={d.incidents} /></div>}
    <div className={`page feed ${filtered ? "" : "phonefeed"}`}><div className="stack">
      <div className="phoneonly"><SearchBox /></div>
      {steps.some((s) => !s.done && !s.optional) && <a className="panel starter" href="/office/setup"><span><strong>Get started with Vardren</strong><span className="muted">Next: {steps.find((s) => !s.done && !s.optional)!.title.replace(/^./, (c) => c.toLowerCase())}</span></span><span className="strong">{steps.filter((s) => s.done && !s.optional).length} of {steps.filter((s) => !s.optional).length}</span></a>}
      {help + late > 0 && <a className="note bad strong" href={p.can("live.read") ? "/control" : "/office/todo"}>{help > 0 && `${help} request${help === 1 ? "" : "s"} for assistance. `}{late > 0 && `${late} overdue lone-worker check${late === 1 ? "" : "s"}. `}{p.can("live.read") ? "Open the live board." : "Open your to-do list."}</a>}
      {rows.length ? <RecordFeed rows={rows} beside={beside} now={now} /> : <Panel flush><Empty>{f.on ? "Nothing matches these filters." : "Nothing has been recorded yet. Log an incident and it will appear here."}</Empty></Panel>}
      {d.rows.length > wanted && wanted < 200 && <a className="btn quiet" href={`/office?${more}`}>Show more</a>}
    </div><aside className="stack" aria-label="Filters and today">
      {review > 0 && <a className="panel waiting" href="/office/todo"><strong>{review}</strong><span>{review === 1 ? "record is" : "records are"} waiting for your review</span></a>}
      <RecordFilters p={p} f={f} to="/office" />
      <Panel title="On today" flush>{d.shifts.length ? <><ul className="list">{d.shifts.slice(0, 6).map((s) => <li key={s.id}><span><strong>{s.person_name}</strong><span className="small muted" style={{ display: "block" }}>{s.site_name}, {timeText(s.starts_at)} to {timeText(s.ends_at)}</span></span><State is={s.status} /></li>)}</ul>{d.shifts.length > 6 && <p className="small" style={{ padding: "0 20px 16px" }}><a href="/office/shifts">See all {d.shifts.length}</a></p>}</> : <Empty>No shifts today.</Empty>}</Panel>
    </aside></div></>;
}
