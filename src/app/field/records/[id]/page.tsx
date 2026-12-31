import { SentFormView } from "@/components/sent-form";
import { whenText } from "@/domain/time";
import { IncidentForm } from "@/components/incident-form";
import { IncidentView } from "@/components/incident-view";
import { ActButton, ActionForm } from "@/components/form";
import { State, bytes } from "@/components/ui";
import { Upload } from "@/components/upload";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
import { recordDetail } from "@/server/records";
export default async function FieldRecord({ params }: { params: Promise<{ id: string }> }) {
  const p = await signedIn();
  const { record: r, evidence, versions, moves, mayEdit } = await orNotFound(recordDetail(p, (await params).id));
  const back = r.status === "rejected" ? versions.find((v) => v.status === "rejected") : null;
  return <><div className="stack" style={{ gap: 8 }}><span className="mono muted">{r.reference}</span><h1>{r.title}</h1><div className="row"><State is={r.status} /><span className="muted">{whenText(r.occurred_at)}{r.site_name && `, ${r.site_name}`}</span></div>{r.sensitivity === "standard" && r.type === "incident" && r.author_id === p.id && <ActButton target={{ action: "chat.thread" }} input={{ recordId: r.id }} label="Discuss with your supervisor" tone="soft" go="/field/messages/{id}" />}</div>
    {back && <p className="note bad"><strong>{back.who} sent this back:</strong> {back.reason}</p>}
    {r.data.details && <section className="panel"><IncidentView d={r.data.details} /></section>}
    {r.data.form ? <section className="panel"><SentFormView form={r.data.form} /></section> : <section className="panel"><p className="pre">{r.body || "No details."}</p></section>}
    {mayEdit && <details className="panel"><summary>Change this record</summary>{r.data.details ? <IncidentForm field person={p.id} sites={[]} here="" takesFiles={false} amend={{ id: r.id, title: r.title, body: r.body, details: r.data.details }} /> : <ActionForm target={{ action: "record.amend" }} extra={{ id: r.id }} submit="Save changes" fields={[{ name: "title", label: "In a few words", required: true, value: r.title }, { name: "body", label: "Details", type: "long", value: r.body }, { name: "reason", label: "What did you change, and why?", required: true }]} />}</details>}
    {moves.map((m) => <ActButton key={m.to} target={{ action: "record.move" }} input={{ id: r.id, to: m.to }} label={m.label} confirm={m.confirm} />)}
    {p.has("evidence") && <section className="panel stack"><h2>Photos and files</h2>{evidence.map((e) => <p key={e.id}>{e.filename} <span className="muted small">{bytes(e.size_bytes)}, {e.status}</span></p>)}{r.author_id === p.id && <Upload kind="evidence" target={r.id} label="Add a photo or file" />}</section>}</>;
}
