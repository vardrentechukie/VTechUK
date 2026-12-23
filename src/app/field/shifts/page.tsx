import { hoursText, timeText, whenText } from "@/domain/time";
import { State } from "@/components/ui";
import { signedIn } from "@/server/principal";
import { listShifts } from "@/server/shifts";
export default async function Shifts() {
  const p = await signedIn(), now = Date.now();
  const all = await listShifts(p, { from: new Date(now - 28 * 86_400_000), to: new Date(now + 60 * 86_400_000), mine: true });
  const next = all.filter((s) => ["scheduled", "on"].includes(s.status)), past = all.filter((s) => !["scheduled", "on"].includes(s.status)).reverse();
  const list = (rows: typeof all, none: string) => rows.length ? <ul className="list">{rows.map((s) => <li key={s.id}><span><strong>{s.site_name}</strong><span className="small muted" style={{ display: "block" }}>{whenText(s.starts_at)} to {timeText(s.ends_at)}{s.worked_minutes !== null && `. Worked ${hoursText(s.worked_minutes)}`}</span></span><State is={s.status} /></li>)}</ul> : <p className="muted" style={{ padding: "0 16px 16px" }}>{none}</p>;
  return <><h1>Your shifts</h1><section className="panel flush"><h2>Coming up</h2>{list(next, "Nothing planned.")}</section><section className="panel flush"><h2>Last four weeks</h2>{list(past, "Nothing yet.")}</section></>;
}
