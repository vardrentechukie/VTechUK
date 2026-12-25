import type { Metadata } from "next";
import { dayText, timeText, whenText } from "@/domain/time";
import { Live } from "@/components/live";
import { Empty, Head, Panel, State } from "@/components/ui";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
import { rotaTrouble } from "@/server/roster";
export const metadata: Metadata = { title: "Rota exceptions" };
export default async function Problems() {
  const { trouble, overrides } = await orNotFound(rotaTrouble(await signedIn())), stop = trouble.filter((s) => s.problems.some((c) => c.blocking)).length;
  return <><Live topics={["shifts"]} /><Head title="Exceptions">{trouble.length ? `In the next four weeks, ${stop ? `${stop} ${stop === 1 ? "shift" : "shifts"} should not go ahead as planned` : "nothing is blocked"}${trouble.length > stop ? `, and ${trouble.length - stop} ${trouble.length - stop === 1 ? "has" : "have"} a warning nobody has accepted` : ""}.` : "Everyone planned for the next four weeks is clear to work."}</Head><div className="page">
    <Panel flush title="Shifts that need attention">{trouble.length ? <ul className="list">{trouble.slice(0, 200).map((s) => <li key={s.id}><span><a className="strong" href={`/office/shifts/${s.id}`}>{s.person_name}</a> {s.status === "draft" && <State is="draft" />}<span className="small muted" style={{ display: "block" }}>{s.site_name}, {whenText(s.starts_at)} to {timeText(s.ends_at)}</span>{s.problems.map((c) => <span key={c.message} className={`flag ${c.blocking ? "stop" : "warn"}`}><b>{c.blocking ? "Blocked" : "Warning"}</b> {c.message}</span>)}</span><a className="btn soft small" href={`/office/shifts/${s.id}`}>Find cover</a></li>)}</ul> : <Empty>This is checked afresh each time you open it, so a licence that runs out or leave approved after the rota was made shows up here.</Empty>}</Panel>
    <Panel flush title="Warnings accepted in the last 30 days">{overrides.length ? <div className="scroll"><table><thead><tr><th>Shift</th><th>Warning</th><th>Reason given</th><th>Accepted by</th></tr></thead><tbody>{overrides.map((o, i) => <tr key={i}><td><a href={`/office/shifts/${o.shift_id}`}>{o.person}</a><div className="small muted">{o.site}, {o.shifts > 1 ? `${o.shifts} shifts, ${dayText(o.starts_at)} to ${dayText(o.last)}` : whenText(o.starts_at)}</div></td><td>{o.message}</td><td>{o.reason}</td><td>{o.who}<div className="small muted">{whenText(o.created_at)}</div></td></tr>)}</tbody></table></div> : <Empty>None.</Empty>}</Panel></div></>;
}
