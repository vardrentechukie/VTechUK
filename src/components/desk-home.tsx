import { ArrowUpRight, FileText } from "lucide-react";
import { typeDef } from "@/domain/record-input";
import { spanText, timeText } from "@/domain/time";
import type { RecordRow } from "@/server/records";
import { typeIcons } from "./record-feed";
import { State } from "./ui";

type Shift = { id: string; person_name: string; site_name: string; starts_at: Date; ends_at: Date; status: string };

/**
 * The office home on a desktop, in the style of the reference: figures first, then what needs someone, who is on, and the latest records.
 * The full feed, with its filters, stays on phones and under All records.
 */
export function DeskHome({ now, live, review, shifts, alerts, waiting, latest, incidents }: { now: Date; live: boolean; review: number; shifts: Shift[]; alerts: RecordRow[]; waiting: RecordRow[]; latest: RecordRow[]; /** Incidents not yet closed. */ incidents: number }) {
  const on = shifts.filter((s) => s.status === "on").length, help = alerts.filter((r) => r.type === "assistance_request"), late = alerts.filter((r) => r.type === "lone_worker_check" && (r.status === "overdue" || r.due_at! < now));
  const needs = [...help, ...late, ...waiting].slice(0, 6);
  const row = (r: RecordRow, urgent = false) => { const Icon = typeIcons[r.type] ?? FileText; return <li key={r.id}><a className={`item ${urgent ? "urgent" : ""}`} href={urgent && live ? "/control" : `/office/records/${r.id}`}><span className={`glyph ${urgent || r.priority === "critical" ? "crit" : ""}`}><Icon aria-hidden /></span><span className="grow"><span className="serif">{r.title}</span><span className="small muted">{typeDef(r.type).label} · {r.reference}{r.site_name ? ` · ${r.site_name}` : ""}</span></span><span className="itemend"><State is={r.status} /><span className="small muted">{spanText(now.getTime() - r.updated_at.getTime())} ago</span></span><ArrowUpRight className="go" aria-hidden /></a></li>; };
  return <div className="deskhome">
    <section className="figures-row" aria-label="Today in figures">
      <a className="fig hero-fig" href={live ? "/control" : "/office/shifts"}><span className="fig-label">On shift now</span><strong>{on}</strong><span className="fig-sub">{shifts.length} shift{shifts.length === 1 ? "" : "s"} today</span><ArrowUpRight className="fig-go" aria-hidden /></a>
      <a className={`fig ${help.length + late.length ? "alarm" : ""}`} href={live ? "/control" : "/office/todo"}><span className="fig-label">Need help now</span><strong>{help.length + late.length}</strong><span className="fig-sub">{help.length} assistance · {late.length} overdue check{late.length === 1 ? "" : "s"}</span><ArrowUpRight className="fig-go" aria-hidden /></a>
      <a className="fig" href="/office/todo"><span className="fig-label">Waiting for review</span><strong>{review}</strong><span className="fig-sub">Records to approve</span><ArrowUpRight className="fig-go" aria-hidden /></a>
      <a className="fig" href="/office/incidents"><span className="fig-label">Open incidents</span><strong>{incidents}</strong><span className="fig-sub">Not yet closed</span><ArrowUpRight className="fig-go" aria-hidden /></a>
    </section>
    <div className="deskcols">
      <section className="panel" aria-labelledby="needs"><div className="panelhead"><h2 id="needs">Needs you</h2><a className="roundbtn" href="/office/todo" aria-label="Open your to-do list"><ArrowUpRight aria-hidden /></a></div>
        {needs.length ? <ul className="items">{needs.map((r) => row(r, r.type === "assistance_request" || r.type === "lone_worker_check"))}</ul> : <p className="muted">Nothing needs you right now.</p>}</section>
      <section className="panel" aria-labelledby="today"><div className="panelhead"><h2 id="today">On today</h2><a className="roundbtn" href="/office/shifts" aria-label="Open the rota"><ArrowUpRight aria-hidden /></a></div>
        {shifts.length ? <ul className="items">{shifts.slice(0, 6).map((s) => <li key={s.id}><a className="item" href="/office/shifts"><span className="face">{s.person_name.split(" ").map((w) => w[0]).join("").slice(0, 2)}</span><span className="grow"><span className="serif">{s.person_name}</span><span className="small muted">{s.site_name} · {timeText(s.starts_at)} to {timeText(s.ends_at)}</span></span><State is={s.status} /><ArrowUpRight className="go" aria-hidden /></a></li>)}</ul> : <p className="muted">No shifts today.</p>}
        {shifts.length > 6 && <a className="btn quiet" href="/office/shifts">{shifts.length - 6} more on the rota</a>}</section>
    </div>
    <section className="panel" aria-labelledby="latest"><div className="panelhead"><h2 id="latest">Latest records</h2><a className="btn quiet small" href="/office/records">See all records</a></div>
      {latest.length ? <ul className="items">{latest.slice(0, 8).map((r) => row(r))}</ul> : <p className="muted">Nothing has been recorded yet. Log an incident and it will appear here.</p>}</section>
  </div>;
}
