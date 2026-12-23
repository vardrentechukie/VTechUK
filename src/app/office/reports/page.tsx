import type { Metadata } from "next";
import { addDays, dateText, hoursText, localParts } from "@/domain/time";
import { ShareForm } from "@/components/share-form";
import { SiteReportView } from "@/components/site-report";
import { Empty, Head, Panel } from "@/components/ui";
import { inTenant } from "@/server/action";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
import { overview, siteReport } from "@/server/reports";
export const metadata: Metadata = { title: "Reports" };
const day = /^\d{4}-\d{2}-\d{2}$/;
export default async function Reports({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const p = await signedIn(), q = await searchParams, today = localParts(new Date()).date;
  const good = (v: string | undefined) => (v && day.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);
  const to = good(q.to) ?? today, asked = good(q.from) ?? addDays(to, -29), from = asked > to || asked < addDays(to, -366) ? addDays(to, -29) : asked, site = p.siteIds.find((s) => s === q.site);
  const data = await orNotFound(overview(p, from, to)), one = site ? await inTenant(p, ({ db }) => siteReport(db, site, from, to)) : null;
  const total = data.bySite.reduce((n, s) => n + s.incidents, 0), top = Math.max(1, ...data.bySite.map((s) => s.incidents)), peak = Math.max(1, ...data.byDay.map((d) => d.incidents)), range = `from=${from}&to=${to}`;
  return <><Head title="Reports">{dateText(from)} to {dateText(to)}.</Head><div className="page"><form className="filters no-print" method="get"><label htmlFor="f">From</label><input id="f" className="input" type="date" name="from" defaultValue={from} max={today} /><label htmlFor="t">to</label><input id="t" className="input" type="date" name="to" defaultValue={to} max={today} /><label className="sr" htmlFor="s">Site</label><select id="s" className="input" name="site" defaultValue={site ?? ""}><option value="">Every site</option>{p.sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select><button className="btn">Show</button></form>
    {one ? <div className="split"><div className="stack"><SiteReportView r={one} /></div><div className="stack no-print"><Panel title="Share with the client"><p className="small muted" style={{ marginBottom: 12 }}>They see exactly these figures, frozen now. No names, and nothing medical or from intelligence. A second person approves it.</p><ShareForm key={site! + range} kind="site_report" targetId={site!} extra={{ from, to }} /></Panel></div></div>
      : <><Panel><div className="figures"><div><strong>{total}</strong><span className="muted">Incidents</span></div><div><strong>{data.bySite.reduce((n, s) => n + s.overdue, 0)}</strong><span className="muted">Missed check-ins</span></div><div><strong>{hoursText(data.bySite.reduce((n, s) => n + s.minutes, 0))}</strong><span className="muted">Hours worked</span></div><div><strong>{data.responseSeconds === null ? "None yet" : data.responseSeconds < 90 ? `${Math.round(data.responseSeconds)} s` : `${Math.round(data.responseSeconds / 60)} min`}</strong><span className="muted">Average time to answer a call for help</span></div><div><strong>{data.reviewHours === null ? "None yet" : `${data.reviewHours} h`}</strong><span className="muted">Average wait for an incident to be approved</span></div></div></Panel>
        <Panel title="Incidents by site">{data.bySite.length ? <div className="bars">{data.bySite.map((s) => <div key={s.site}><span>{s.site}</span><i style={{ width: `${(s.incidents / top) * 100}%`, visibility: s.incidents ? undefined : "hidden" }} /><b>{s.incidents}</b></div>)}</div> : <Empty>No sites.</Empty>}</Panel>
        <Panel title="Incidents by day"><div className="days" role="img" aria-label={`Incidents each day, ${total} in all, at most ${Math.max(0, ...data.byDay.map((d) => d.incidents))} in a day`}>{data.byDay.map((d) => <i key={d.day} title={`${dateText(d.day)}: ${d.incidents}`} style={{ height: `${(d.incidents / peak) * 100}%` }} />)}</div><div className="row between small muted" style={{ marginTop: 6 }}><span>{dateText(from)}</span><span>Highest: {Math.max(0, ...data.byDay.map((d) => d.incidents))} in a day</span><span>{dateText(to)}</span></div></Panel></>}
    <Panel title="Export to a spreadsheet" className="no-print"><p className="muted" style={{ marginBottom: 12 }}>Each export is recorded in the audit trail.</p><div className="row"><a className="btn quiet" href={`/api/export?what=records&${range}`}>Records</a><a className="btn quiet" href={`/api/export?what=hours&${range}`}>Hours</a>{p.can("admin.manage") && <a className="btn quiet" href={`/api/export?what=audit&${range}`}>Audit trail</a>}</div></Panel></div></>;
}
