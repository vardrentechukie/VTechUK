import { redirect } from "next/navigation";
import { currentPrincipal } from "@/lib/page-auth";
import { listRecords } from "@/server/records";
import { StatusBadge } from "@/components/status-badge";
import { can } from "@/domain/access";
import { minutesUntilDue, urgencyRank } from "@/domain/lone-worker";

export const dynamic = "force-dynamic";

/** Live board: overdue first, then the nearest due time. Time is shown in plain words. */
export default async function ControlRoom() {
  const p = await currentPrincipal();
  if (!p) redirect("/login");
  if (!can(p.role, "live.read")) redirect("/office");
  const now = new Date();
  const live = (await listRecords(p, { onlyOpen: true })).filter((r) => r.status === "active" || r.status === "overdue" || r.type === "incident");
  const sorted = [...live].sort((a, b) => urgencyRank(a.dueAt ? new Date(a.dueAt) : null, now) - urgencyRank(b.dueAt ? new Date(b.dueAt) : null, now));
  return (
    <main style={{ padding: "1.25rem" }}>
      <div className="page-header">
        <h1>Control room</h1>
        <span className="muted">Updated {now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span>
      </div>
      {sorted.length === 0 && <p className="muted">Nothing live. Lone workers and open incidents appear here.</p>}
      <div className="board">
        {sorted.map((r) => {
          const due = r.dueAt ? new Date(r.dueAt) : null;
          const mins = due ? minutesUntilDue(due, now) : null;
          return (
            <article key={r.id} className={`tile-control ${r.status === "overdue" ? "is-overdue" : ""}`}>
              <div className="mono">{r.reference}</div>
              <h3 style={{ marginTop: "0.25rem" }}>{r.title}</h3>
              <p className="muted" style={{ margin: "0 0 0.5rem" }}>{r.siteName ?? "Organisation-wide"}</p>
              <StatusBadge status={r.status} />
              {mins !== null && (
                <p className="clock" style={{ margin: "0.5rem 0 0" }}>
                  {mins < 0 ? `Overdue by ${Math.abs(mins)} min` : `Due in ${mins} min`}
                </p>
              )}
            </article>
          );
        })}
      </div>
    </main>
  );
}
