import type { Metadata } from "next";
import { addDays, dateText, dayText, fromLondon, hoursText, localParts, timeText } from "@/domain/time";
import { distanceText } from "@/domain/patrol";
import { ActButton, ActionForm } from "@/components/form";
import { Live } from "@/components/live";
import { Head, Panel, State, opts } from "@/components/ui";
import { WeekBoard, weekStart } from "@/components/week-board";
import { listPeople } from "@/server/admin";
import { signedIn } from "@/server/principal";
import { listShifts } from "@/server/shifts";
export const metadata: Metadata = { title: "Shifts" };
export default async function Shifts({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const p = await signedIn(), q = await searchParams, today = localParts(new Date()).date;
  const base = /^\d{4}-\d{2}-\d{2}$/.test(q.week ?? "") && !Number.isNaN(Date.parse(q.week!)) ? q.week! : today, from = weekStart(base), to = addDays(from, 7);
  const [shifts, people] = await Promise.all([listShifts(p, { from: fromLondon(from, "00:00"), to: fromLondon(to, "00:00") }), listPeople(p)]);
  const manage = p.can("workforce.manage"), waiting = shifts.filter((s) => s.status === "finished").length;
  return <><Live topics={["shifts"]} /><Head title="Shifts" actions={<><a className="btn soft" href={`?week=${addDays(from, -7)}`}>Week before</a><a className="btn soft" href={`?week=${to}`}>Week after</a></>}>{dateText(from)} to {dateText(addDays(from, 6))}. {waiting ? `${waiting} with hours to approve.` : "No hours waiting for approval."}</Head>
    <div className="page">{manage && <Panel><details><summary>Plan a shift</summary><ActionForm two target={{ action: "shift.create" }} submit="Save shift" fields={[{ name: "personId", label: "Person", type: "select", required: true, options: opts(people.filter((x) => x.active)) }, { name: "siteId", label: "Site", type: "select", required: true, options: opts(p.sites) }, { name: "date", label: "Date", type: "date", required: true, value: base >= today ? base : today }, { name: "start", label: "Starts", type: "time", required: true }, { name: "end", label: "Ends", type: "time", required: true, hint: "Earlier than the start means the next day" }, { name: "breakMinutes", label: "Unpaid break (minutes)", type: "number", value: "0" }, { name: "overtime", label: "Pay as overtime", type: "check" }, { name: "acceptWarnings", label: "Go ahead anyway if there are warnings", type: "check" }]} /></details></Panel>}
      <Panel title="This week" flush><WeekBoard shifts={shifts} from={from} today={today} links /></Panel>
      {Array.from({ length: 7 }, (_, i) => addDays(from, i)).map((day) => { const rows = shifts.filter((s) => localParts(s.starts_at).date === day); return rows.length > 0 && <Panel key={day} flush title={`${dayText(`${day}T12:00:00Z`)}${day === today ? ", today" : ""}`}><ul className="list">{rows.map((s) => <li key={s.id} id={s.id}><span><strong>{s.person_name}</strong><span className="muted" style={{ display: "block" }}>{s.site_name}, {timeText(s.starts_at)} to {timeText(s.ends_at)}{s.overtime && ", overtime"}{s.started_at && `. Started ${timeText(s.started_at)}`}{s.finished_at && `, finished ${timeText(s.finished_at)}`}{s.worked_minutes !== null && `. ${hoursText(s.worked_minutes)} worked`}</span>{s.start_distance !== null && s.start_distance > s.radius_metres && <span className="small" style={{ display: "block", color: "var(--critical-text)" }}>Booked on {distanceText(s.start_distance)} from the site</span>}</span>
        <div className="row" style={{ justifyContent: "flex-end" }}><State is={s.status} />{manage && ["scheduled", "missed"].includes(s.status) && s.ends_at > new Date() && <a className="btn soft small" href={`/office/shifts/${s.id}`}>Find cover</a>}{manage && s.status === "scheduled" && <ActButton target={{ action: "shift.cancel" }} input={{ id: s.id }} label="Cancel shift" tone="quiet small" confirm={`${s.person_name} will be told that this shift is cancelled.`} />}
          {manage && s.person_id !== p.id && ["finished", "missed"].includes(s.status) && <details><summary className="small">Approve hours</summary><ActionForm target={{ action: "shift.approve" }} extra={{ id: s.id }} submit="Approve" fields={[{ name: "workedMinutes", label: "Paid minutes", type: "number", required: true, value: String(s.worked_minutes ?? 0) }, { name: "reason", label: "Reason, if you change it" }]} /></details>}</div></li>)}</ul></Panel>; })}</div></>;
}
