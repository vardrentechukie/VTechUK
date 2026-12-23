import { Patrol } from "@/components/field";
import { questionsOf } from "@/domain/patrol";
import { signedIn } from "@/server/principal";
import { listCheckpoints } from "@/server/shifts";
export default async function PatrolPage() {
  const p = await signedIn();
  const points = await listCheckpoints(p);
  return <><h1>Patrol</h1>{points.length ? <Patrol person={p.id} points={points.map((c) => ({ id: c.id, name: c.name, site: c.site_name, needsCode: c.needs_code, questions: questionsOf(c.questions), lastAt: c.last_at?.toISOString() ?? null, lastBy: c.last_by }))} /> : <p className="muted">No checkpoints are set up at your sites. Your supervisor adds them.</p>}</>;
}
