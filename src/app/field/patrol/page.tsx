import { Patrol } from "@/components/field";
import { questionsOf } from "@/domain/patrol";
import { signedIn } from "@/server/principal";
import { listCheckpoints, patrolBoard } from "@/server/shifts";
import { timeText } from "@/domain/time";
export default async function PatrolPage() {
  const p = await signedIn();
  const [points, rounds] = await Promise.all([listCheckpoints(p), patrolBoard(p, 0)]), due = rounds.filter((r) => r.now);
  return <><h1>Patrol</h1>{due.length > 0 && <section className="panel flush rounds"><ul className="list">{due.map((r) => <li key={r.id}><span><strong>{r.name}</strong><span className="small muted" style={{ display: "block" }}>{r.site}. {r.now!.running ? `Due by ${timeText(r.now!.end)}` : `Next from ${timeText(r.now!.start)} to ${timeText(r.now!.end)}`}</span></span>{r.now!.running && <span className={`state ${r.now!.done >= r.now!.needed ? "good" : "warn"}`}>{r.now!.done} of {r.now!.needed}</span>}</li>)}</ul></section>}{points.length ? <Patrol person={p.id} points={points.map((c) => ({ id: c.id, name: c.name, site: c.site_name, needsCode: c.needs_code, questions: questionsOf(c.questions), lastAt: c.last_at?.toISOString() ?? null, lastBy: c.last_by }))} /> : <p className="muted">No checkpoints are set up at your sites. Your supervisor adds them.</p>}</>;
}
