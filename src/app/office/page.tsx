import Link from "next/link";
import { currentPrincipal } from "@/lib/page-auth";
import { listRecords } from "@/server/records";
import { StatusBadge } from "@/components/status-badge";

export const dynamic = "force-dynamic";

export default async function Today() {
  const p = (await currentPrincipal())!;
  const records = await listRecords(p, { onlyOpen: true });
  const pending = records.filter((r) => r.status === "pending");
  const overdue = records.filter((r) => r.status === "overdue");
  const active = records.filter((r) => r.status === "active");
  return (
    <>
      <div className="page-header">
        <div>
          <h1>Today</h1>
          <p className="muted" style={{ margin: 0 }}>What needs your decision first.</p>
        </div>
      </div>
      <div className="grid-figures">
        <div className="figure"><span className="muted">Awaiting review</span><strong>{pending.length}</strong></div>
        <div className="figure"><span className="muted">Overdue check-ins</span><strong style={{ color: overdue.length ? "var(--critical-text)" : undefined }}>{overdue.length}</strong></div>
        <div className="figure"><span className="muted">Active</span><strong>{active.length}</strong></div>
      </div>
      <div className="card">
        <h2>Needs a decision</h2>
        {pending.length + overdue.length === 0 ? (
          <p className="muted">Nothing needs a decision. Nothing is waiting on you.</p>
        ) : (
          <table>
            <thead><tr><th>Reference</th><th>Title</th><th>Site</th><th>Status</th></tr></thead>
            <tbody>
              {[...overdue, ...pending].map((r) => (
                <tr key={r.id}>
                  <td className="mono"><Link href={`/office/records/${r.id}`}>{r.reference}</Link></td>
                  <td>{r.title}</td>
                  <td>{r.siteName ?? "Organisation-wide"}</td>
                  <td><StatusBadge status={r.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
