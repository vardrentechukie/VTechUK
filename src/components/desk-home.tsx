import { ArrowUpRight, CalendarClock, FileText, Sparkles, UserPlus } from "lucide-react";
import { typeDef } from "@/domain/record-input";
import { addDays, spanText, timeText } from "@/domain/time";
import { isoDay, mondayOf } from "@/domain/roster";
import type { RecordRow } from "@/server/records";
import { typeIcons } from "./record-feed";
import { State } from "./ui";

type Shift = { id: string; person_name: string; site_name: string; starts_at: Date; ends_at: Date; status: string };
/** Leave or absence that falls in this week or next. Dates are London calendar days. */
export type Away = { id: string; kind: "leave" | "absence"; status: string; person_id: string; name: string; job_title: string | null; type: string; starts: string; ends: string };
/** Someone being taken on, with how many of their onboarding steps are done. */
export type Joining = { id: string; name: string; job_title: string | null; total: number; done: number };

const initials = (name: string) => name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();
const dayLetters = ["M", "T", "W", "T", "F", "S", "S"];
const tone = (a: Away) => (a.kind === "absence" ? (a.type === "Sickness" ? "sick" : "other") : a.type === "Annual leave" ? "holiday" : "paid");
const toneName = { holiday: "Annual leave", paid: "Other leave", sick: "Sickness", other: "Absence" } as const;
const until = (from: Date, to: Date) => { const m = Math.round((to.getTime() - from.getTime()) / 60000); return m < 60 ? `In ${m} min` : m < 24 * 60 ? `In ${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ""}`.trim() : ""; };

/** Who is off over this week and next, one row a person: weekends hatched, today ringed, a coloured bar for each spell away. */
function AwayGrid({ today, away }: { today: string; away: Away[] }) {
  const start = mondayOf(today), days = Array.from({ length: 14 }, (_, i) => addDays(start, i)), at = days.indexOf(today);
  const people = [...new Map(away.map((a) => [a.person_id, a])).values()];
  return <div className="tl" style={{ ["--today" as string]: at }}>
    <div className="tl-row tl-head" aria-hidden><span className="tl-who" />
      <div className="tl-days">{days.map((d, i) => <span key={d} className={`tl-day ${isoDay(d) > 5 ? "we" : ""} ${i === at ? "now" : ""}`}><small>{dayLetters[isoDay(d) - 1]}</small>{Number(d.slice(8))}</span>)}</div></div>
    {people.length ? people.map((who) => <div className="tl-row" key={who.person_id}>
      <a className="tl-who" href={`/office/people/${who.person_id}`}><span className="face">{initials(who.name)}</span><span><strong>{who.name}</strong><small>{who.job_title || "Officer"}</small></span></a>
      <div className="tl-days">{days.map((d) => <span key={d} className={`tl-cell ${isoDay(d) > 5 ? "we" : ""}`} />)}
        {away.filter((a) => a.person_id === who.person_id).map((a) => {
          const from = Math.max(0, days.indexOf(a.starts < start ? start : a.starts)), to = a.ends > days[13] ? 13 : days.indexOf(a.ends);
          const t = tone(a), pending = a.status === "submitted", span = to - from + 1, what = a.type || toneName[t];
          return <a key={a.id} href={`/office/registers/${a.kind}/${a.id}`} className={`tl-bar ${t} ${pending ? "pending" : ""} ${span < 3 ? "short" : ""}`} style={{ gridColumn: `${from + 1} / ${to + 2}` }}
            aria-label={`${a.name}: ${what}, ${a.starts} to ${a.ends}${pending ? ", waiting for a decision" : ""}`} title={`${what}${pending ? " (waiting for a decision)" : ""}`}>
            <span className="tl-dot" aria-hidden /><span className="tl-text" aria-hidden>{what}</span>{pending && span > 3 && <span className="tl-pill" aria-hidden>Waiting</span>}</a>;
        })}</div></div>)
      : <p className="muted tl-empty">Nobody is off this week or next.</p>}
  </div>;
}

/**
 * The office home on a desktop, after the reference: who is away, what is coming up, who is joining and Theo, then what needs someone.
 * The full feed, with its filters, stays on phones and under All records.
 */
export function DeskHome({ now, today, first, theo, away, joining, live, review, shifts, alerts, waiting, latest, incidents }: { now: Date; today: string; first: string; theo: boolean; away: Away[]; joining: Joining[]; live: boolean; review: number; shifts: Shift[]; alerts: RecordRow[]; waiting: RecordRow[]; latest: RecordRow[]; /** Incidents not yet closed. */ incidents: number }) {
  const on = shifts.filter((s) => s.status === "on").length, help = alerts.filter((r) => r.type === "assistance_request"), late = alerts.filter((r) => r.type === "lone_worker_check" && (r.status === "overdue" || r.due_at! < now));
  const needs = [...help, ...late, ...waiting].slice(0, 6), next = shifts.filter((s) => s.starts_at > now).slice(0, 4), staff = away.length > 0 || joining.length > 0 || theo;
  const row = (r: RecordRow, urgent = false) => { const Icon = typeIcons[r.type] ?? FileText; return <li key={r.id}><a className={`item ${urgent ? "urgent" : ""}`} href={urgent && live ? "/control" : `/office/records/${r.id}`}><span className={`glyph ${urgent || r.priority === "critical" ? "crit" : ""}`}><Icon aria-hidden /></span><span className="grow"><span className="serif">{r.title}</span><span className="small muted">{typeDef(r.type).label} · {r.reference}{r.site_name ? ` · ${r.site_name}` : ""}</span></span><span className="itemend"><State is={r.status} /><span className="small muted">{spanText(now.getTime() - r.updated_at.getTime())} ago</span></span><ArrowUpRight className="go" aria-hidden /></a></li>; };
  return <div className="deskhome">
    <section className="figures-row" aria-label="Today in figures">
      <a className="fig hero-fig" href={live ? "/control" : "/office/shifts"}><span className="fig-label">On shift now</span><strong>{on}</strong><span className="fig-sub">{shifts.length} shift{shifts.length === 1 ? "" : "s"} today</span><ArrowUpRight className="fig-go" aria-hidden /></a>
      <a className={`fig ${help.length + late.length ? "alarm" : ""}`} href={live ? "/control" : "/office/todo"}><span className="fig-label">Need help now</span><strong>{help.length + late.length}</strong><span className="fig-sub">{help.length} assistance · {late.length} overdue check{late.length === 1 ? "" : "s"}</span><ArrowUpRight className="fig-go" aria-hidden /></a>
      <a className="fig" href="/office/todo"><span className="fig-label">Waiting for review</span><strong>{review}</strong><span className="fig-sub">Records to approve</span><ArrowUpRight className="fig-go" aria-hidden /></a>
      <a className="fig" href="/office/incidents"><span className="fig-label">Open incidents</span><strong>{incidents}</strong><span className="fig-sub">Not yet closed</span><ArrowUpRight className="fig-go" aria-hidden /></a>
    </section>

    <div className="deskgrid"><div className="deskmain">
      <section className="panel" aria-labelledby="away"><div className="panelhead"><h2 id="away">Planned leave and absence</h2>
        <div className="row"><span className="keyline"><i className="holiday" />Annual leave<i className="paid" />Other leave<i className="sick" />Sickness</span><a className="roundbtn" href="/office/registers/leave" aria-label="Open leave"><ArrowUpRight aria-hidden /></a></div></div>
        <AwayGrid today={today} away={away} /></section>
      {staff && <section className="panel" aria-labelledby="joining"><div className="panelhead"><h2 id="joining">Onboarding</h2><a className="roundbtn" href="/office/people?stage=onboarding" aria-label="Open onboarding"><ArrowUpRight aria-hidden /></a></div>
        {joining.length ? <ul className="joiners">{joining.map((j) => <li key={j.id}><a className="joiner" href={`/office/people/${j.id}`}>
          <span className="face big">{initials(j.name)}</span><strong>{j.name}</strong><span className="small muted">{j.job_title || "Officer"}</span>
          <span className="meter" aria-hidden><i style={{ width: `${j.total ? Math.round((j.done / j.total) * 100) : 0}%` }} /></span>
          {j.total ? <span className="small"><strong>{j.done}/{j.total}</strong> steps done</span> : <span className="small muted">No steps set yet</span>}</a></li>)}
          <li><a className="joiner add" href="/office/people/new"><UserPlus aria-hidden /><strong>Add a person</strong></a></li></ul>
          : <p className="muted">Nobody is being taken on. People you add appear here until their steps are done.</p>}</section>}
      {(theo || !staff) && <section className="panel" aria-labelledby="needs"><div className="panelhead"><h2 id="needs">Needs you</h2><a className="roundbtn" href="/office/todo" aria-label="Open your to-do list"><ArrowUpRight aria-hidden /></a></div>
        {needs.length ? <ul className="items">{needs.map((r) => row(r, r.type === "assistance_request" || r.type === "lone_worker_check"))}</ul> : <p className="muted">Nothing needs you right now.</p>}</section>}
      <section className="panel" aria-labelledby="latest"><div className="panelhead"><h2 id="latest">Latest records</h2><a className="btn quiet small" href="/office/records">See all records</a></div>
        {latest.length ? <ul className="items">{latest.slice(0, 6).map((r) => row(r))}</ul> : <p className="muted">Nothing has been recorded yet. Log an incident and it will appear here.</p>}</section>
    </div><div className="deskside">
      <section className="panel" aria-labelledby="next"><div className="panelhead"><h2 id="next">Coming up</h2><a className="roundbtn" href="/office/shifts" aria-label="Open the rota"><ArrowUpRight aria-hidden /></a></div>
        {next.length ? <ul className="events">{next.map((s, i) => <li key={s.id}><a className={`event ${i === 0 ? "soon" : ""}`} href="/office/shifts">
          <span className="event-top"><strong>{s.site_name}</strong>{i === 0 && until(now, s.starts_at) && <span className="tl-pill">{until(now, s.starts_at)}</span>}</span>
          <span className="small">{s.person_name}</span>
          <span className="chips"><span className="chip"><CalendarClock aria-hidden />{timeText(s.starts_at)} to {timeText(s.ends_at)}</span><State is={s.status} /></span></a></li>)}</ul>
          : <p className="muted">No more shifts start today.</p>}</section>


      {theo ? <section className="panel theo-card" aria-labelledby="theo"><span className="orb" aria-hidden><Sparkles /></span>
        <h2 id="theo">Hello {first}</h2><p className="muted">What can I help with today?</p>
        <div className="chips">{["Who is working today?", "Which licences run out soon?", "Incidents waiting for review"].map((q) => <a key={q} className="chip" href={`/office/theo?ask=${encodeURIComponent(q)}`}>{q}</a>)}</div>
        <form className="askbox" action="/office/theo"><textarea aria-label="Ask Theo" name="ask" maxLength={300} rows={2} placeholder="Ask Theo anything" required />
          <div className="row"><span className="small muted">Theo sees only what you can</span><button className="btn yellow small" type="submit">Ask</button></div></form></section>
        : staff ? <section className="panel" aria-labelledby="needs2"><div className="panelhead"><h2 id="needs2">Needs you</h2></div>{needs.length ? <ul className="items">{needs.map((r) => row(r, r.type === "assistance_request" || r.type === "lone_worker_check"))}</ul> : <p className="muted">Nothing needs you right now.</p>}</section> : null}
    </div>


    </div>
  </div>;
}
