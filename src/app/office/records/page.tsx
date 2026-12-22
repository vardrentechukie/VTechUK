import Link from "next/link";
import { currentPrincipal } from "@/lib/page-auth";
import { listRecords } from "@/server/records";
import { StatusBadge } from "@/components/status-badge";
import { recordTypes, type RecordType } from "@/domain/record-input";

export const dynamic = "force-dynamic";

const typeLabel: Record<RecordType, string> = {
  incident: "Incident",
  notebook_entry: "Notebook",
  lone_worker_check: "Lone worker",
  patrol_checkpoint: "Patrol",
  form_submission: "Form",
};

export default async function RecordsPage({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const { type } = await searchParams;
  const filter = type && (recordTypes as readonly string[]).includes(type) ? (type as RecordType) : undefined;
  const p = (await currentPrincipal())!;
  const records = await listRecords(p, { type: filter });
  return (
    <>
      <div className="page-header">
        <h1>Records</h1>
        <form method="get" style={{ display: "flex", gap: "0.5rem" }}>
          <label htmlFor="type" className="sr-only">Type</label>
          <select id="type" name="type" defaultValue={filter ?? ""} style={{ width: "auto" }}>
            <option value="">All types</option>
            {recordTypes.map((t) => (
              <option key={t} value={t}>{typeLabel[t]}</option>
            ))}
          </select>
          <button className="btn btn-quiet" type="submit">Filter</button>
        </form>
      </div>
      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        <table>
          <thead><tr><th>Reference</th><th>Type</th><th>Title</th><th>Site</th><th>Author</th><th>Status</th></tr></thead>
          <tbody>
            {records.length === 0 && <tr><td colSpan={6} className="muted">No records match.</td></tr>}
            {records.map((r) => (
              <tr key={r.id}>
                <td className="mono"><Link href={`/office/records/${r.id}`}>{r.reference}</Link></td>
                <td>{typeLabel[r.type]}</td>
                <td>{r.title}</td>
                <td>{r.siteName ?? "Organisation-wide"}</td>
                <td>{r.authorName}</td>
                <td><StatusBadge status={r.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
