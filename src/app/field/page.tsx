import Link from "next/link";
import { currentPrincipal } from "@/lib/page-auth";
import { listRecords } from "@/server/records";
import { StatusBadge } from "@/components/status-badge";

export const dynamic = "force-dynamic";

export default async function FieldHome() {
  const p = (await currentPrincipal())!;
  const mine = await listRecords(p);
  const nextCheck = mine.find((r) => r.type === "lone_worker_check" && (r.status === "active" || r.status === "overdue"));
  return (
    <>
      <section className="hero" aria-labelledby="next">
        <h2 id="next">{nextCheck ? (nextCheck.status === "overdue" ? "Check-in overdue" : "Check-in due") : "No check-in due"}</h2>
        <p style={{ margin: 0 }}>
          {nextCheck
            ? `${nextCheck.title}${nextCheck.dueAt ? ` · due ${new Date(nextCheck.dueAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : ""}`
            : "Start a check-in when you begin lone working."}
        </p>
      </section>
      <div className="tiles">
        <Link className="tile tile-incident" href="/field/report/incident">Report incident</Link>
        <Link className="tile tile-notebook" href="/field/report/notebook_entry">Notebook entry</Link>
        <Link className="tile tile-check" href="/field/report/lone_worker_check">Start check-in</Link>
        <Link className="tile tile-form" href="/field/report/form_submission">Submit form</Link>
      </div>
      <h2 style={{ marginTop: "1.5rem" }}>My records</h2>
      {mine.length === 0 ? (
        <p className="muted">Nothing yet. What you report appears here.</p>
      ) : (
        <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
          {mine.slice(0, 20).map((r) => (
            <li key={r.id} className="card" style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem" }}>
              <span>
                <span className="mono">{r.reference}</span>
                <br />
                {r.title}
              </span>
              <StatusBadge status={r.status} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
