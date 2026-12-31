import type { Metadata } from "next";
import { dayText, timeText } from "@/domain/time";
import { Empty, Head, Panel } from "@/components/ui";
import { signedIn } from "@/server/principal";
import { patrolBoard } from "@/server/shifts";
export const metadata: Metadata = { title: "Patrol log" };
/** Every patrol round at your sites: what is due now, and each window of the last week, done or missed. */
export default async function PatrolLog() {
  const p = await signedIn(), rounds = await patrolBoard(p, 7), all = rounds.flatMap((r) => r.windows), missed = all.filter((w) => w.status === "missed").length;
  return <><Head title="Patrol log">{all.length ? `${all.length - missed} of ${all.length} patrols done in the last 7 days${missed ? `, ${missed} missed` : ""}.` : "Patrols done and missed, by round."}</Head><div className="page stack">
    {rounds.length ? rounds.map((r) => { const done = r.windows.filter((w) => w.status === "done").length;
      return <Panel key={r.id} flush title={`${r.site}: ${r.name}`}><div style={{ padding: "0 20px 14px" }} className="small muted">Every {r.every}, {r.hours}. {r.windows.length ? `${done} of ${r.windows.length} done this week.` : ""}</div>
        {r.now && <p className={`note ${r.now.running && r.now.done < r.now.needed ? "warnbox" : "good"}`} style={{ margin: "0 20px 14px" }}>{r.now.running ? <>Due now, by {timeText(r.now.end)}: <strong>{r.now.done} of {r.now.needed}</strong> checkpoints scanned.</> : <>Next patrol from {dayText(r.now.start)} {timeText(r.now.start)} to {timeText(r.now.end)}.</>}</p>}
        {r.windows.length > 0 && <div className="scroll"><table><thead><tr><th>Window</th><th className="num">Checkpoints</th><th>Result</th></tr></thead><tbody>{r.windows.map((w) => <tr key={w.start.toISOString()}><td>{dayText(w.start)} {timeText(w.start)} to {timeText(w.end)}</td><td className="num">{w.done} of {w.needed}</td><td><span className={`state ${w.status === "done" ? "good" : "bad"}`}>{w.status === "done" ? "Done" : "Missed"}</span></td></tr>)}</tbody></table></div>}
      </Panel>; }) : <Panel><Empty>No patrol rounds yet. Add one under Patrol rounds: for example, every 2 hours from 22:00 to 06:00 at a site with checkpoints.</Empty></Panel>}
  </div></>;
}
