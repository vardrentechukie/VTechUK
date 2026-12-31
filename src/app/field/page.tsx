import { waitingAcks } from "@/server/chat";
import { addDays, dateText, dayText, fromLondon, hoursText, localParts } from "@/domain/time";
import { Assistance, ReadBriefing } from "@/components/field";
import { Duty } from "@/components/duty";
import { ActButton } from "@/components/form";
import { Jobs } from "@/components/jobs";
import { Live } from "@/components/live";
import { Faces, State } from "@/components/ui";
import { ArrowUpRight, BadgeAlert, BookOpen, CalendarDays, NotebookPen, ScrollText } from "lucide-react";
import { weekStart } from "@/components/week-board";
import { myIncidentActions } from "@/server/incidents";
import { inTenant } from "@/server/action";
import { signedIn } from "@/server/principal";
import { briefingsRead, findItems } from "@/server/registers";
import { findRecords, myJobs } from "@/server/records";
import { findShifts, shiftCompany, siteLoneMinutes, sitePlace, unsignedBeforeBooking } from "@/server/shifts";

export default async function FieldHome() {
  const p = await signedIn();
  const now = new Date();
  const today = localParts(now).date, monday = weekStart(today);
  const { asked, check, shifts, tasks, briefings, sent, week } = await inTenant(p, async ({ db }) => ({
    asked: await myIncidentActions(db, p),
    check: (await findRecords(db, p, { types: ["lone_worker_check"], statuses: ["active", "overdue"], mine: true, limit: 1 }))[0],
    shifts: await findShifts(db, p, { from: new Date(now.getTime() - 86_400_000), to: new Date(now.getTime() + 14 * 86_400_000), mine: true, statuses: ["scheduled", "on", "missed"] }),
    tasks: await findItems(db, p, "task", { status: "open", mine: true }), briefings: (await findItems(db, p, "briefing", { status: "active" })).slice(0, 5),
    week: (await findShifts(db, p, { from: fromLondon(monday, "00:00"), to: fromLondon(addDays(monday, 7), "00:00"), mine: true })).filter((s) => s.status !== "cancelled"),
    sent: await findRecords(db, p, { statuses: ["rejected"], mine: true }),
  }));
  const acks = await waitingAcks(p);
  const shift = shifts.find((s) => s.status === "on") ?? shifts.find((s) => s.ends_at > now);
  const near = shift && (shift.status === "on" || shift.starts_at.getTime() - now.getTime() < 3_600_000);
  const { jobs, unsigned, place, lone, read } = await inTenant(p, async ({ db }) => ({ jobs: await myJobs(db, p), unsigned: shift && shift.status !== "on" ? await unsignedBeforeBooking(db, p, shift.site_id) : [], place: shift && shift.status !== "on" ? await sitePlace(db, shift.site_id) : undefined, lone: shift ? await siteLoneMinutes(db, shift.site_id) : null, read: await briefingsRead(db, p, briefings.map((b) => b.id)) }));
  const company = shift?.status === "on" ? await inTenant(p, ({ db }) => shiftCompany(db, p, shift)) : null;
  const planned = week.reduce((n, s) => n + Math.round((s.ends_at.getTime() - s.starts_at.getTime()) / 60_000) - s.break_minutes, 0);
  const phone = String(p.settings.controlPhone ?? "");
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const duty = shift ? { id: shift.id, status: shift.status, siteId: shift.site_id, site: shift.site_name, startsAt: shift.starts_at.toISOString(), endsAt: shift.ends_at.toISOString(), startedAt: shift.started_at?.toISOString() ?? null } : null;
  return <><Live topics={["records", "shifts"]} /><h1 className="sr">Home</h1>
    {acks.length > 0 && <section className="panel tint m-yellow stack" style={{ gap: 8 }} role="alert"><h2>Please read and acknowledge</h2>{acks.map((a) => <a key={a.id} className="btn" href={`/field/messages/${a.channel_id}`}>{a.channel}: {a.body.slice(0, 60)}{a.body.length > 60 ? "…" : ""}</a>)}</section>}
    <Jobs person={p.id} jobs={jobs.map((j) => ({ id: j.id, status: j.status, instructions: j.instructions, site: j.site_name }))} />
    {unsigned.length > 0 && <section className="panel tint m-lavender stack" style={{ gap: 10 }}><h2>Read and sign before you clock in</h2>{unsigned.map((u) => <a key={u.id} className="btn" href={`/field/documents/${u.id}`}>{u.title}</a>)}</section>}
    <Duty person={p.id} shift={duty} near={Boolean(near && !unsigned.length)} lone={lone} place={place} controlPhone={phone} sites={p.sites} server={check ? { id: check.id, title: check.title, dueAt: check.due_at!.toISOString(), interval: check.interval_minutes ?? 60 } : null} />
    <Assistance person={p.id} sites={p.sites} controlPhone={phone} />
    <section className="panel weekcard" aria-labelledby="week"><div className="sheet-head"><div><h2 id="week">This week</h2><p className="small muted">{dateText(today)} · {planned ? `${hoursText(planned)} scheduled` : "Nothing scheduled"}{company ? ` · ${company.done}/${company.total} patrol points` : ""}</p></div><a className="roundbtn" href="/field/shifts" aria-label="Your shifts"><CalendarDays aria-hidden /></a></div>
    <div className="weekdays" aria-label={`This week: ${planned ? `${hoursText(planned)} scheduled` : "nothing scheduled"}`}>{days.map((d, i) => { const has = week.some((s) => localParts(s.starts_at).date === d); return <a key={d} href="/field/shifts" className={`${d === today ? "now" : d < today ? "past" : ""} ${has ? "has" : ""} ${i > 4 ? "we" : ""}`} aria-label={`${dayText(`${d}T12:00:00Z`)} ${Number(d.slice(8))}${has ? ", you have a shift" : ""}`}><small>{dayText(`${d}T12:00:00Z`)[0]}</small>{Number(d.slice(8))}</a>; })}</div></section>
    {company && <div className="pair"><a className="panel" href="/field/patrol"><span>Patrol points<br /><strong>{company.total ? `${company.done}/${company.total}` : "None"}</strong></span>{company.total > 0 && <span className="bar plain"><i style={{ width: `${(company.done / company.total) * 100}%` }} /></span>}</a><div className="panel"><span>On site with you</span>{company.names.length ? <Faces names={company.names} /> : <span className="muted small">Nobody else is booked on</span>}</div></div>}
    {asked.length > 0 && <section className="panel flush"><h2>Asked of you</h2><ul className="list">{asked.map((a) => <li key={a.id}><span><strong>{a.title}</strong>{a.detail && <span className="small pre" style={{ display: "block" }}>{a.detail}</span>}<span className={`small ${a.due_on && a.due_on < today ? "wrong" : "muted"}`} style={{ display: "block" }}>{a.due_on ? `By ${dateText(a.due_on)}. ` : ""}About {a.reference}</span></span><ActButton target={{ action: "incident.action_end" }} input={{ id: a.id, to: "done" }} label="Done" tone="quiet small" ask={{ name: "note", label: "Anything to add?", optional: true }} /></li>)}</ul></section>}
    {sent.length > 0 && <section className="panel flush"><h2>Sent back to you</h2><ul className="list">{sent.map((r) => <li key={r.id}><a href={`/field/records/${r.id}`}>{r.title}</a><State is={r.status} /></li>)}</ul></section>}
    <section aria-labelledby="write"><h2 id="write" className="section-title">Write something</h2><nav className="quick" aria-label="Write something">{([["/field/report/incident", "Incident", "Something has happened", BadgeAlert, "q-yellow"], ["/field/report/notebook_entry", "Notebook", "Your own notes", NotebookPen, "q-lavender"], ["/field/report/occurrence", "Occurrence book", "The site log", BookOpen, "q-peach"], ["/field/report/statement", "Statement", "A signed account", ScrollText, "q-mint"]] as const).map(([href, title, sub, Icon, tone]) => <a key={href} className={`quicktile ${tone}`} href={href} aria-label={title === "Incident" ? "Report an incident" : title}><span className="quickicon"><Icon aria-hidden /></span><ArrowUpRight className="quickgo" aria-hidden /><span className="quickname">{title}</span><span className="quicksub">{sub}</span></a>)}</nav></section>
    {tasks.length > 0 && <section className="panel flush"><h2>Your tasks</h2><ul className="list">{tasks.map((t) => <li key={t.id}><span>{t.title}{t.data.detail && <span className="muted small" style={{ display: "block" }}>{t.data.detail}</span>}</span><DoneTask id={t.id} /></li>)}</ul></section>}
    {briefings.length > 0 && <section className="panel stack"><h2>Briefings</h2>{briefings.map((b) => <details key={b.id} open={!read.has(b.id)}><summary>{b.title}</summary><div className="stack" style={{ gap: 10 }}><p className="pre">{b.data.detail}</p>{read.has(b.id) ? <p className="small muted">You have read this.</p> : <div><ReadBriefing person={p.id} id={b.id} title={b.title} /></div>}</div></details>)}</section>}
  </>;
}
const DoneTask = ({ id }: { id: string }) => <ActButton target={{ action: "item.move" }} input={{ id, to: "done" }} label="Done" tone="quiet small" />;
