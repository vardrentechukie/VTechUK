import type { Metadata } from "next";
import { dateText, whenText } from "@/domain/time";
import { ActionForm } from "@/components/form";
import { Empty, Head, Panel, State } from "@/components/ui";
import { listDocuments } from "@/server/evidence";
import { signedIn } from "@/server/principal";
export const metadata: Metadata = { title: "Documents" };
export default async function Documents() {
  const p = await signedIn(), rows = await listDocuments(p), manage = p.can("documents.manage"), waiting = rows.filter((d) => d.status === "pending").length, sign = rows.filter((d) => d.status === "published" && d.needs_signature && !d.signed).length;
  return <><Head tint="lilac" title="Documents">{[sign && `${sign} for you to sign`, manage && waiting && `${waiting} waiting for approval`].filter(Boolean).join(". ") || "Everything is up to date"}.</Head><div className="page">
    {manage && <Panel><details><summary>Add a document</summary><ActionForm two target={{ action: "document.create" }} submit="Continue to add the file" go="/office/documents/{id}" fields={[{ name: "title", label: "Title", required: true }, { name: "category", label: "Type", type: "select", required: true, options: ["Policy", "Assignment instructions", "Risk assessment", "Form", "Contract", "Other"].map((v) => ({ value: v, label: v })) }, { name: "reviewOn", label: "Review on", type: "date" }, { name: "needsSignature", label: "Everyone has to read and sign it", type: "check" }]} /></details></Panel>}
    <Panel flush>{rows.length ? <div className="scroll"><table><thead><tr><th>Document</th><th>Type</th><th>Version</th><th>Changed</th><th>Review on</th><th>State</th></tr></thead><tbody>{rows.map((d) => <tr key={d.id}><td><a className="main" href={`/office/documents/${d.id}`}>{d.title}</a>{d.needs_signature && d.status === "published" && <div className="small muted">{d.signed ? "You have signed it" : "Needs your signature"}</div>}</td><td>{d.category}</td><td>{d.current_version || "No file"}</td><td>{whenText(d.updated_at)}</td><td>{d.review_on ? dateText(d.review_on) : "Not set"}</td><td><State is={d.status} /></td></tr>)}</tbody></table></div> : <Empty>No documents yet.</Empty>}</Panel></div></>;
}
