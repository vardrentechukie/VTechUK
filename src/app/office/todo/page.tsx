import type { Metadata } from "next";
import { daysUntil, registerKinds } from "@/domain/register-kinds";
import { dateText, fromLondon, addDays, localParts, timeText, whenText } from "@/domain/time";
import { Live } from "@/components/live";
import { typeDef } from "@/domain/record-input";
import { Empty, Head, Panel, State } from "@/components/ui";
import { myIncidentActions } from "@/server/incidents";
import { ActButton } from "@/components/form";
import { inTenant } from "@/server/action";
import { signedIn } from "@/server/principal";
import { findItems, mayManage } from "@/server/registers";
import { findRecords } from "@/server/records";
import { findShifts } from "@/server/shifts";
export const metadata: Metadata = { title: "To do" };
export default async function Today() {
  const p = await signedIn(), now = new Date(), day = localParts(now).date;
  const d = await inTenant(p, async ({ db }) => {
    const items = async (id: string, status: string) => { const k = registerKinds.find((x) => x.id === id)!; return mayManage(p, k) ? (await findItems(db, p, id, { status })).map((i) => ({ ...i, k })) : []; };
    const expiring = [];
    for (const k of registerKinds.filter((x) => x.group === "Compliance" && mayManage(p, x))) expiring.push(...(await findItems(db, p, k.id)).filter((i) => i.expires_on && i.status !== "withdrawn" && daysUntil(i.expires_on, now) <= 30).map((i) => ({ ...i, k })));
    return { asked: await myIncidentActions(db, p), review: p.can("record.review") ? (await findRecords(db, p, { statuses: ["pending"] })).filter((r) => r.author_id !== p.id && r.type !== "handover") : [], overdue: await findRecords(db, p, { statuses: ["overdue"] }), help: await findRecords(db, p, { types: ["assistance_request"], statuses: ["active"] }),
      requests: [...(await items("leave", "submitted")), ...(await items("expense", "submitted"))], expiring: expiring.sort((a, b) => a.expires_on!.localeCompare(b.expires_on!)),
      hours: p.can("workforce.manage") ? await findShifts(db, p, { from: new Date(now.getTime() - 60 * 86_400_000), to: now, statuses: ["finished", "missed"] }) : [], shifts: await findShifts(db, p, { from: fromLondon(day, "00:00"), to: fromLondon(addDays(day, 1), "00:00") }) };
  });
  const urgent = d.overdue.length + d.help.length, total = d.asked.length + d.review.length + d.requests.length + d.hours.length;
  return <><Live topics={["records", "shifts", "notifications"]} /><Head title="To do" actions={<a className="btn quiet" href="/office/records/new">New record</a>}>{urgent ? `${urgent} live alert${urgent === 1 ? "" : "s"} now. ` : ""}{total ? `${total} thing${total === 1 ? "" : "s"} waiting for you.` : "Nothing is waiting for you."}</Head>
    <div className="page">
      {urgent > 0 && <a className="note bad strong" href={p.can("live.read") ? "/control" : "/office/records"}>{d.help.length > 0 && `${d.help.length} request${d.help.length === 1 ? "" : "s"} for assistance. `}{d.overdue.length > 0 && `${d.overdue.length} overdue lone-worker check${d.overdue.length === 1 ? "" : "s"}. `}Open the control room.</a>}
      <div className="split"><div className="stack">
        <Panel title="Records to review" flush>{d.review.length ? <ul className="list">{d.review.slice(0, 12).map((r) => <li key={r.id}><span><a className="strong" href={`/office/records/${r.id}`}>{r.title}</a><span className="small muted" style={{ display: "block" }}>{typeDef(r.type).label}{r.site_name && `, ${r.site_name}`}. {r.author_name}, {whenText(r.occurred_at)}</span></span>{r.priority !== "normal" && <span className={`state ${r.priority === "critical" ? "bad" : "warn"}`}>{r.priority === "critical" ? "Critical" : "Serious"}</span>}</li>)}</ul> : <Empty>Nothing to review.</Empty>}</Panel>
        {d.asked.length > 0 && <Panel title="Asked of you" flush><ul className="list">{d.asked.map((a) => <li key={a.id}><span><strong>{a.title}</strong><span className={`small ${a.due_on && a.due_on < day ? "wrong" : "muted"}`} style={{ display: "block" }}>{a.due_on ? `By ${dateText(a.due_on)}. ` : ""}About {a.reference}</span></span><ActButton target={{ action: "incident.action_end" }} input={{ id: a.id, to: "done" }} label="Done" tone="quiet small" /></li>)}</ul></Panel>}
        {d.requests.length > 0 && <Panel title="Requests to decide" flush><ul className="list">{d.requests.map((i) => <li key={i.id}><span><a className="strong" href={`/office/registers/${i.kind}/${i.id}`}>{i.person_name}: {i.title}</a><span className="small muted" style={{ display: "block" }}>{i.data.startDate ? `${dateText(String(i.data.startDate))} to ${dateText(String(i.data.endDate))}` : i.k.label}</span></span><State is={i.status} kind={i.k} /></li>)}</ul></Panel>}
        {d.hours.length > 0 && <Panel title="Hours to approve" flush><ul className="list">{d.hours.slice(0, 8).map((s) => <li key={s.id}><span><a className="strong" href={`/office/shifts/attendance#${s.id}`}>{s.person_name}</a><span className="small muted" style={{ display: "block" }}>{s.site_name}, {whenText(s.starts_at)}</span></span><State is={s.status} /></li>)}</ul></Panel>}
      </div><div className="stack">
        <Panel title="On today" flush>{d.shifts.length ? <ul className="list">{d.shifts.filter((s) => s.status !== "cancelled").map((s) => <li key={s.id}><span><strong>{s.person_name}</strong><span className="small muted" style={{ display: "block" }}>{s.site_name}, {timeText(s.starts_at)} to {timeText(s.ends_at)}</span></span><State is={s.status} /></li>)}</ul> : <Empty>No shifts today.</Empty>}</Panel>
        {d.expiring.length > 0 && <Panel title="Expired or running out" flush><ul className="list">{d.expiring.slice(0, 10).map((i) => { const left = daysUntil(i.expires_on!, now); return <li key={i.id}><span><a className="strong" href={`/office/registers/${i.kind}/${i.id}`}>{i.person_name ?? i.site_name ?? i.title}</a><span className="small muted" style={{ display: "block" }}>{i.title}</span></span><span className={`state ${left < 0 ? "bad" : "warn"}`}>{left < 0 ? `${-left} day${left === -1 ? "" : "s"} ago` : left === 0 ? "Today" : `${left} day${left === 1 ? "" : "s"}`}</span></li>; })}</ul></Panel>}
      </div></div></div></>;
}
