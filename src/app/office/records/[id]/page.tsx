import { notFound } from "next/navigation";
import { currentPrincipal } from "@/lib/page-auth";
import { getRecord } from "@/server/records";
import { StatusBadge } from "@/components/status-badge";
import { RecordActions } from "./record-actions";
import { can } from "@/domain/access";
import { HttpError } from "@/server/errors";

export const dynamic = "force-dynamic";

export default async function RecordPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const p = (await currentPrincipal())!;
  let record;
  try {
    record = await getRecord(p, id);
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) notFound();
    throw error;
  }
  return (
    <>
      <div className="page-header">
        <div>
          <p className="mono muted" style={{ margin: 0 }}>{record.reference} · version {record.version}</p>
          <h1>{record.title}</h1>
        </div>
        <StatusBadge status={record.status} />
      </div>
      <div className="card">
        <p className="muted" style={{ margin: 0 }}>
          {record.siteName ?? "Organisation-wide"} · {record.authorName} · updated {new Date(record.updatedAt).toLocaleString("en-GB")}
          {record.dueAt && <> · due {new Date(record.dueAt).toLocaleString("en-GB")}</>}
        </p>
        <p style={{ whiteSpace: "pre-wrap" }}>{record.body || "No details."}</p>
        <RecordActions id={record.id} status={record.status} title={record.title} body={record.body} canAmend={can(p.role, "record.amend")} canReview={can(p.role, "record.review")} isAuthor={record.authorId === p.personId} />
      </div>
      <div className="card">
        <h2>History</h2>
        <table>
          <thead><tr><th>Version</th><th>When</th><th>Status</th><th>Title</th><th>Reason</th></tr></thead>
          <tbody>
            {record.versions.map((v) => (
              <tr key={v.version}>
                <td>{v.version}</td>
                <td>{new Date(v.createdAt).toLocaleString("en-GB")}</td>
                <td>{v.status}</td>
                <td>{v.title}</td>
                <td>{v.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="card">
        <h2>Audit</h2>
        <ul style={{ margin: 0, paddingLeft: "1.25rem" }}>
          {record.audit.map((a, i) => (
            <li key={i}><span className="mono">{new Date(a.createdAt).toLocaleString("en-GB")}</span> · {a.action} · {a.actor ?? "System"}</li>
          ))}
        </ul>
      </div>
    </>
  );
}
