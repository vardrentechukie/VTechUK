import { addDays, dateText, dayText, fromLondon, hoursText, localParts, timeText, whenText } from "@/domain/time";
import { Assistance, BookOn, LoneWorker, ReadBriefing } from "@/components/field";
import { ActButton } from "@/components/form";
import { Jobs } from "@/components/jobs";
import { Live } from "@/components/live";
import { Faces, State } from "@/components/ui";
import { Ring } from "@/components/ring";
import { BadgeAlert, BookOpen, CalendarDays, NotebookPen, ScrollText } from "lucide-react";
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
  const shift = shifts.find((s) => s.status === "on") ?? shifts.find((s) => s.ends_at > now);
  const near = shift && (shift.status === "on" || shift.starts_at.getTime() - now.getTime() < 3_600_000);
  const { jobs, unsigned, place, lone, read } = await inTenant(p, async ({ db }) => ({ jobs: await myJobs(db, p), unsigned: shift && shift.status !== "on" ? await unsignedBeforeBooking(db, p, shift.site_id) : [], place: shift && shift.status !== "on" ? await sitePlace(db, shift.site_id) : undefined, lone: shift && shift.status !== "on" ? await siteLoneMinutes(db, shift.site_id) : null, read: await briefingsRead(db, p, briefings.map((b) => b.id)) }));
  const company = shift?.status === "on" ? await inTenant(p, ({ db }) => shiftCompany(db, p, shift)) : null;
  const planned = week.reduce((n, s) => n + Math.round((s.ends_at.getTime() - s.starts_at.getTime()) / 60_000) - s.break_minutes, 0);
  const phone = String(p.settings.controlPhone ?? "");
  const ring = check ? { label: "Next check-in", sub: `Every ${check.interval_minutes ?? 60} minutes`, mode: "count" as const, from: new Date(check.due_at!.getTime() - (check.interval_minutes ?? 60) * 60_000).toISOString(), to: check.due_at!.toISOString() }
    : shift?.status === "on" ? { label: `On shift at ${shift.site_name}`, sub: `Until ${timeText(shift.ends_at)}`, mode: "since" as const, from: (shift.started_at ?? shift.starts_at).toISOString(), to: shift.ends_at.toISOString() }
    : shift ? { label: near ? "Starting soon" : "Your next shift", sub: `${shift.site_name}${near ? "" : `, ${dayText(shift.starts_at.toISOString())}`}`, mode: "still" as const, big: timeText(shift.starts_at) }
    : { label: "No shifts booked", sub: "In the next two weeks", mode: "still" as const, big: "0" };
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  return <><Live topics={["records", "shifts"]} /><h1 className="sr">Home</h1>
    <section className="hero" aria-label="Now"><Ring {...ring} />
      <div className="weekdays" aria-label={`This week: ${planned ? `${hoursText(planned)} scheduled` : "nothing scheduled"}`}>{days.map((d) => { const has = week.some((s) => localParts(s.starts_at).date === d); return <a key={d} href="/field/shifts" className={`${d === today ? "now" : d < today ? "past" : ""} ${has ? "has" : ""}`} aria-label={`${dayText(`${d}T12:00:00Z`)} ${Number(d.slice(8))}${has ? ", you have a shift" : ""}`}>{dayText(`${d}T12:00:00Z`)[0]}</a>; })}</div></section>
    <div className="sheet-body">
    <div className="sheet-head"><div><h2>Today, {dateText(today)}</h2><p className="small muted">{planned ? `${hoursText(planned)} scheduled this week` : "Nothing scheduled this week"}{company ? ` · ${company.done}/${company.total} patrol points` : ""}</p></div><a className="roundbtn" href="/field/shifts" aria-label="Your shifts"><CalendarDays aria-hidden /></a></div>
    <Jobs person={p.id} jobs={jobs.map((j) => ({ id: j.id, status: j.status, instructions: j.instructions, site: j.site_name }))} />
    {unsigned.length > 0 && <section className="panel tint m-lavender stack" style={{ gap: 10 }}><h2>Read and sign before you start</h2>{unsigned.map((u) => <a key={u.id} className="btn" href={`/field/documents/${u.id}`}>{u.title}</a>)}</section>}
    <div className="duty">{!check && (shift ? <section className={`next shift ${near ? "" : "plain"} ${shift.status === "on" && shift.ends_at < now ? "alarm" : ""}`} aria-label="Your shift"><div><h2>{shift.status === "on" ? `Active shift · ${timeText(shift.starts_at)} to ${timeText(shift.ends_at)}` : near ? `Starting soon · ${timeText(shift.starts_at)} to ${timeText(shift.ends_at)}` : "Your next shift"}</h2><p className="small">{shift.site_name}{!near && `, ${whenText(shift.starts_at)} to ${timeText(shift.ends_at)}`}{shift.status === "on" && shift.started_at && `. Booked on at ${timeText(shift.started_at)}.`}{shift.status === "on" && shift.ends_at < now && " Your shift has ended: finish it if you have left."}</p></div>{near && !unsigned.length && <BookOn person={p.id} shift={{ id: shift.id, status: shift.status, siteId: shift.site_id, site: shift.site_name }} place={place} lone={lone} />}</section>
      : <p className="muted">You have no shifts in the next two weeks.</p>)}
    <LoneWorker person={p.id} sites={p.sites} controlPhone={phone} shiftLine={shift?.status === "on" ? { title: `Active shift · ${timeText(shift.starts_at)} to ${timeText(shift.ends_at)}`, site: `${shift.site_name}${shift.started_at ? `. Booked on at ${timeText(shift.started_at)}.` : ""}` } : null} offered={Boolean(near && shift?.status !== "on" && !unsigned.length)} server={check ? { id: check.id, title: check.title, dueAt: check.due_at!.toISOString(), interval: check.interval_minutes ?? 60 } : null} /></div>
    <Assistance person={p.id} sites={p.sites} controlPhone={phone} />
    {company && <div className="pair"><a className="panel" href="/field/patrol"><span>Patrol points<br /><strong>{company.total ? `${company.done}/${company.total}` : "None"}</strong></span>{company.total > 0 && <span className="bar plain"><i style={{ width: `${(company.done / company.total) * 100}%` }} /></span>}</a><div className="panel"><span>On site with you</span>{company.names.length ? <Faces names={company.names} /> : <span className="muted small">Nobody else is booked on</span>}</div></div>}
    {check && shift?.status === "on" && <BookOn person={p.id} shift={{ id: shift.id, status: shift.status, siteId: shift.site_id, site: shift.site_name }} quiet />}
    {asked.length > 0 && <section className="panel flush"><h2>Asked of you</h2><ul className="list">{asked.map((a) => <li key={a.id}><span><strong>{a.title}</strong>{a.detail && <span className="small pre" style={{ display: "block" }}>{a.detail}</span>}<span className={`small ${a.due_on && a.due_on < today ? "wrong" : "muted"}`} style={{ display: "block" }}>{a.due_on ? `By ${dateText(a.due_on)}. ` : ""}About {a.reference}</span></span><ActButton target={{ action: "incident.action_end" }} input={{ id: a.id, to: "done" }} label="Done" tone="quiet small" ask={{ name: "note", label: "Anything to add?", optional: true }} /></li>)}</ul></section>}
    {sent.length > 0 && <section className="panel flush"><h2>Sent back to you</h2><ul className="list">{sent.map((r) => <li key={r.id}><a href={`/field/records/${r.id}`}>{r.title}</a><State is={r.status} /></li>)}</ul></section>}
    <section aria-labelledby="write"><h2 id="write" className="section-title">Write something</h2><nav className="quick" aria-label="Write something">{([["/field/report/incident", "Report an incident", BadgeAlert, "q-yellow"], ["/field/report/notebook_entry", "Notebook", NotebookPen, "q-lavender"], ["/field/report/occurrence", "Occurrence book", BookOpen, "q-peach"], ["/field/report/statement", "Statement", ScrollText, "q-mint"]] as const).map(([href, title, Icon, tone]) => <a key={href} className={`quicktile ${tone}`} href={href}><span className="quickicon"><Icon aria-hidden /></span><span>{title}</span></a>)}</nav></section>
    {tasks.length > 0 && <section className="panel flush"><h2>Your tasks</h2><ul className="list">{tasks.map((t) => <li key={t.id}><span>{t.title}{t.data.detail && <span className="muted small" style={{ display: "block" }}>{t.data.detail}</span>}</span><DoneTask id={t.id} /></li>)}</ul></section>}
    {briefings.length > 0 && <section className="panel stack"><h2>Briefings</h2>{briefings.map((b) => <details key={b.id} open={!read.has(b.id)}><summary>{b.title}</summary><div className="stack" style={{ gap: 10 }}><p className="pre">{b.data.detail}</p>{read.has(b.id) ? <p className="small muted">You have read this.</p> : <div><ReadBriefing person={p.id} id={b.id} title={b.title} /></div>}</div></details>)}</section>}
    </div>
  </>;
}
const DoneTask = ({ id }: { id: string }) => <ActButton target={{ action: "item.move" }} input={{ id, to: "done" }} label="Done" tone="quiet small" />;
