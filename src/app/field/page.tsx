import { hoursText, timeText, whenText } from "@/domain/time";
import { Assistance, BookOn, LoneWorker } from "@/components/field";
import { ActButton } from "@/components/form";
import { Live } from "@/components/live";
import { State } from "@/components/ui";
import { inTenant } from "@/server/action";
import { signedIn } from "@/server/principal";
import { findItems } from "@/server/registers";
import { findRecords } from "@/server/records";
import { findShifts } from "@/server/shifts";

export default async function FieldHome() {
  const p = await signedIn();
  const now = new Date();
  const { check, shifts, tasks, briefings, sent } = await inTenant(p, async ({ db }) => ({
    check: (await findRecords(db, p, { types: ["lone_worker_check"], statuses: ["active", "overdue"], mine: true, limit: 1 }))[0],
    shifts: await findShifts(db, p, { from: new Date(now.getTime() - 86_400_000), to: new Date(now.getTime() + 14 * 86_400_000), mine: true, statuses: ["scheduled", "on", "missed"] }),
    tasks: await findItems(db, p, "task", { status: "open", mine: true }), briefings: (await findItems(db, p, "briefing", { status: "active" })).slice(0, 5),
    sent: await findRecords(db, p, { statuses: ["rejected"], mine: true }),
  }));
  const shift = shifts.find((s) => s.status === "on") ?? shifts.find((s) => s.ends_at > now);
  const near = shift && (shift.status === "on" || shift.starts_at.getTime() - now.getTime() < 3_600_000);
  const phone = String(p.settings.controlPhone ?? "");
  return <><Live topics={["records", "shifts"]} /><h1 className="sr">Home</h1>
    {(check || near || !shift) && <LoneWorker person={p.id} sites={p.sites} controlPhone={phone} server={check ? { id: check.id, title: check.title, dueAt: check.due_at!.toISOString(), interval: check.interval_minutes ?? 60 } : null} />}
    {shift ? <section className={`next ${check ? "m-grey" : ""}`} aria-label="Your shift"><h2>{shift.status === "on" ? "You are on shift" : near ? "Your shift is about to start" : "Your next shift"}</h2><p>{shift.site_name}<br />{shift.status === "on" ? `Started ${timeText(shift.started_at!)}. Ends ${timeText(shift.ends_at)}.` : `${whenText(shift.starts_at)} to ${timeText(shift.ends_at)} (${hoursText(Math.round((shift.ends_at.getTime() - shift.starts_at.getTime()) / 60_000))})`}</p>{near && <BookOn person={p.id} shift={{ id: shift.id, status: shift.status }} />}</section>
      : <p className="muted">You have no shifts in the next two weeks.</p>}
    <Assistance person={p.id} sites={p.sites} controlPhone={phone} />
    {sent.length > 0 && <section className="panel flush"><h2>Sent back to you</h2><ul className="list">{sent.map((r) => <li key={r.id}><a href={`/field/records/${r.id}`}>{r.title}</a><State is={r.status} /></li>)}</ul></section>}
    <div className="tiles"><a className="tile m-peach" href="/field/report/incident">Report an incident</a><a className="tile m-lavender" href="/field/report/notebook_entry">Notebook</a><a className="tile m-ice" href="/field/report/occurrence">Occurrence book</a><a className="tile m-mint" href="/field/patrol">Patrol</a></div>
    {tasks.length > 0 && <section className="panel flush"><h2>Your tasks</h2><ul className="list">{tasks.map((t) => <li key={t.id}><span>{t.title}{t.data.detail && <span className="muted small" style={{ display: "block" }}>{t.data.detail}</span>}</span><DoneTask id={t.id} /></li>)}</ul></section>}
    {briefings.length > 0 && <section className="panel stack"><h2>Briefings</h2>{briefings.map((b) => <details key={b.id}><summary>{b.title}</summary><p className="pre">{b.data.detail}</p></details>)}</section>}
  </>;
}
const DoneTask = ({ id }: { id: string }) => <ActButton target={{ action: "item.move" }} input={{ id, to: "done" }} label="Done" tone="quiet small" />;
