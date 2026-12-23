import { whenText } from "@/domain/time";
import { ActButton } from "@/components/form";
import { ShareForm } from "@/components/share-form";
import { SignDocument } from "@/components/sign-document";
import { Empty, Head, Panel, State, bytes } from "@/components/ui";
import { Upload } from "@/components/upload";
import { documentDetail } from "@/server/evidence";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
export default async function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const p = await signedIn(), { document: d, versions, signatures, outstanding, manage } = await orNotFound(documentDetail(p, (await params).id));
  const move = (to: string, label: string, tone = "", confirm?: string) => <ActButton target={{ action: "document.move" }} input={{ id: d.id, to }} label={label} tone={tone} confirm={confirm} />;
  return <><Head tint="lilac" title={d.title} actions={d.current_version > 0 && <a className="btn" href={`/api/files/document/${d.id}`}>Open version {d.current_version}</a>}>{d.category}.</Head><div className="page"><div className="split"><div className="stack">
    {d.needs_signature && d.status === "published" && !d.signed && <Panel title="Read and sign"><SignDocument id={d.id} name={p.name} /></Panel>}
    <Panel title="Versions" flush>{versions.length ? <ul className="list">{versions.map((v) => <li key={v.version}><span><strong>{v.status === "verified" ? <a href={`/api/files/document/${d.id}?version=${v.version}`}>Version {v.version}</a> : `Version ${v.version}`}</strong><span className="small muted" style={{ display: "block" }}>{v.filename}, {bytes(v.size_bytes)}. {v.who}, {whenText(v.created_at)}</span></span><State is={v.status} /></li>)}</ul> : <Empty>Add the file to continue.</Empty>}{manage && d.status !== "retired" && <div style={{ padding: "4px 20px 18px" }}><Upload kind="document" target={d.id} label={versions.length ? "Add a new version" : "Add the file"} /></div>}</Panel>
    {manage && d.needs_signature && <Panel title="Signatures" flush>{outstanding.length > 0 && <p style={{ padding: "0 20px 12px" }}><strong>Not signed yet:</strong> {outstanding.join(", ")}</p>}{signatures.length ? <ul className="list">{signatures.map((s, i) => <li key={i}><span>{s.who}<span className="small muted" style={{ display: "block" }}>Signed as {s.typed_name}, version {s.version}</span></span><span className="small muted">{whenText(s.signed_at)}</span></li>)}</ul> : <Empty>Nobody has signed yet.</Empty>}</Panel>}</div>
    <div className="stack"><Panel><div className="stack"><div><State is={d.status} /></div>{manage && <>{d.status === "draft" && d.current_version > 0 && move("pending", "Send for approval")}{d.status === "pending" && (d.submitted_by === p.id ? <p className="small muted">Someone else has to approve a document you submitted.</p> : <>{move("published", "Approve and publish", "", d.needs_signature ? "Everyone will be asked to read and sign it." : "Everyone will be able to read it.")}{move("draft", "Return to draft", "quiet")}</>)}{d.status === "published" && move("retired", "Retire", "quiet", "People will no longer see this document. It is kept with its signatures.")}</>}{d.needs_signature && d.signed && <p className="note good">You have signed this version.</p>}</div></Panel>
      {manage && d.status === "published" && <Panel><details><summary>Share outside the organisation</summary><p className="small muted" style={{ marginBottom: 12 }}>A second person has to approve it.</p><ShareForm kind="document" targetId={d.id} /></details></Panel>}</div></div></div></>;
}
