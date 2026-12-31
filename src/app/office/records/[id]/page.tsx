import { SentFormView } from "@/components/sent-form";
import { isFinal } from "@/domain/lifecycle";
import { grading } from "@/domain/grading";
import { detailLines } from "@/domain/incident";
import { IncidentForm } from "@/components/incident-form";
import { IncidentBelow, IncidentSide } from "@/components/incident-panels";
import { IncidentView } from "@/components/incident-view";
import { typeDef } from "@/domain/record-input";
import { localParts, whenText } from "@/domain/time";
import { ActButton, ActionForm } from "@/components/form";
import { Live } from "@/components/live";
import { Head, Panel, State, bytes } from "@/components/ui";
import { Upload } from "@/components/upload";
import { IntelReason } from "@/components/intel-reason";
import { HttpError } from "@/server/errors";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
import { incidentFile } from "@/server/incidents";
import { recordDetail } from "@/server/records";
export default async function RecordPage({ params }: { params: Promise<{ id: string }> }) {
  const p = await signedIn(), { id } = await params;
  const found = await recordDetail(p, id).catch((error) => { if (error instanceof HttpError && error.status === 404 && p.can("intel.use") && !p.intelOpen) return null; return orNotFound(Promise.reject(error)); });
  if (!found) return <><Head title="Nothing to show" /><div className="page"><IntelReason><p>There is no record here that you can open. If it is an intelligence report, say why you need it.</p></IntelReason></div></>;
  const { record: r, linked, response, versions, evidence, moves, mayEdit } = found, g = r.data.grading, text = (list: readonly (readonly [string, string])[], v: string) => list.find(([k]) => k === v)?.[1] ?? v;
  const mine = r.author_id === p.id, file = r.type === "incident" && r.status !== "draft" && r.data.details && p.can("record.review") ? await incidentFile(p, id) : null;
  return <><Live topics={["records"]} /><Head title={r.title} code={r.reference} actions={<>{r.sensitivity === "standard" && ["incident", "handover"].includes(r.type) && <ActButton target={{ action: "chat.thread" }} input={{ recordId: r.id }} label={r.type === "handover" ? "Discuss the handover" : "Discuss in chat"} tone="soft" go="/office/messages/{id}" />}{file && <a className="btn quiet" href={`/api/files/incident/${r.id}?for=file`}>Download the file</a>}{evidence.length > 0 && p.can("evidence.manage") && p.has("evidence") && <a className="btn soft" href={`/api/files/bundle/${r.id}`}>Download the evidence bundle</a>}</>}>{typeDef(r.type).label}{r.site_name && ` at ${r.site_name}`}. Written by {r.author_name}.</Head>
    <div className="page"><div className="split"><div className="stack">
      {r.sensitivity !== "standard" && <p className="note">Restricted: only people cleared for {r.sensitivity} records can read this, and each time someone does is recorded.</p>}
      {g && <Panel title="Grading"><dl className="facts"><dt>Source</dt><dd>{text(grading.source, g.source)}</dd><dt>Information</dt><dd>{text(grading.information, g.information)}</dd><dt>Handling</dt><dd>{text(grading.handling, g.handling)}</dd></dl></Panel>}
      {r.data.discreet && <p className="note bad"><strong>Discreet.</strong> The officer asked not to be called or radioed.</p>}
      {r.data.details && <Panel title="The incident"><IncidentView d={r.data.details} /></Panel>}
      {r.data.form && <Panel title={r.data.form.name}><SentFormView form={r.data.form} /></Panel>}
      {!r.data.form && <Panel title={r.data.details ? "What happened" : "What was recorded"}><p className="pre">{r.body || "No details were given."}</p></Panel>}
      {p.has("evidence") && <Panel title="Evidence" flush>{evidence.length > 0 && <ul className="list">{evidence.map((e) => <li key={e.id}><span><a className="strong" href={`/office/evidence/${e.id}`}>{e.filename}</a><span className="small muted" style={{ display: "block" }}>{e.exhibit}. {e.who}, {whenText(e.created_at)}, {bytes(e.size_bytes)}</span></span><State is={e.status} /></li>)}</ul>}<div style={{ padding: "4px 20px 18px" }}>{(mine || p.can("evidence.manage") || p.can("live.manage")) ? <Upload kind="evidence" target={r.id} label="Add evidence" /> : !evidence.length && <p className="muted">None.</p>}</div></Panel>}
      {file && <IncidentBelow r={r} f={file} />}
      {response.length > 0 && <Panel title="Response"><ul className="history">{response.map((x, i) => <li key={i}><strong>{x.action}</strong> <span className="muted">{x.who}, {whenText(x.created_at)}</span>{x.note && <div>{x.note}</div>}</li>)}</ul></Panel>}
      <Panel title="History"><ul className="history">{versions.map((v, i) => { const old = versions[i + 1], changed = old && (old.title !== v.title || old.body !== v.body || (old.details && JSON.stringify(old.details) !== JSON.stringify(v.details))); return <li key={v.version}><strong>{v.who ?? "Vardren"}</strong> <span className="muted">{whenText(v.created_at)}, version {v.version}</span><div>{v.reason}</div>{changed && <details className="small"><summary>What it said before</summary><div className="note">{old.title !== v.title && <p className="strong">{old.title}</p>}{old.details && <ul>{detailLines(old.details).map((l) => <li key={l}>{l}</li>)}</ul>}<p className="pre">{old.body || "No details."}</p></div></details>}</li>; })}</ul></Panel>
      {mayEdit && r.data.details && <Panel className="no-print"><details><summary>{isFinal(r.status) ? "Amend this locked record" : "Correct this record"}</summary><IncidentForm key={r.version} person={p.id} sites={[]} here="" takesFiles={false} amend={{ id: r.id, title: r.title, body: r.body, details: r.data.details }} /></details></Panel>}
    </div><div className="stack">
      <Panel><div className="stack"><div><State is={r.status} /></div>{moves.map((m) => <ActButton key={m.to} target={{ action: "record.move" }} input={{ id: r.id, to: m.to }} label={m.label} confirm={m.confirm} tone={m.to === "approved" || m.to === "resolved" || m.to === "pending" ? "" : "quiet"} ask={m.to === "rejected" ? { name: "note", label: "What needs changing?" } : undefined} />)}
        {r.status === "pending" && mine && <p className="small muted">Someone else reviews your own records.</p>}
        <dl className="facts small"><dt>Happened</dt><dd>{whenText(r.occurred_at)}</dd><dt>Last change</dt><dd>{whenText(r.updated_at)}</dd><dt>Version</dt><dd>{r.version}</dd>{r.due_at && <><dt>Check-in due</dt><dd>{whenText(r.due_at)}</dd></>}{r.assignee_name && <><dt>Dealing with it</dt><dd>{r.assignee_name}</dd></>}</dl></div></Panel>
      {file && <IncidentSide p={p} r={r} f={file} today={localParts(new Date()).date} />}
      {r.sensitivity === "standard" && (r.hold_at || p.can("record.review")) && <Panel>{r.hold_at ? <div className="stack"><p><strong>Kept on purpose.</strong> {r.hold_reason}<span className="small muted" style={{ display: "block" }}>{whenText(r.hold_at)}</span></p>{p.can("admin.manage") && <ActButton target={{ action: "record.hold" }} input={{ id: r.id, on: false }} label="No longer needed" tone="quiet small" confirm="It can then be deleted when it is old enough, if your settings say so." />}</div> : <ActButton target={{ action: "record.hold" }} input={{ id: r.id, on: true }} label="Keep this record" tone="quiet small" confirm="It is never deleted automatically, however old it gets." ask={{ name: "reason", label: "Why? For example, an insurance claim" }} />}</Panel>}
      {(linked.length > 0 || p.role !== "officer") && <Panel title="Linked records"><div className="stack">{linked.map((l) => <p key={l.id}><a className="strong" href={`/office/records/${l.id}`}>{l.title}</a><span className="small muted" style={{ display: "block" }}>{typeDef(l.type).label}, {l.reference}</span></p>)}{file && <a className="small" href={`/office/records/new?type=statement&about=${r.id}`}>Add a statement about this</a>}{p.role !== "officer" && <details><summary className="small">Link another record</summary><ActionForm target={{ action: "record.link" }} extra={{ id: r.id }} submit="Link" fields={[{ name: "reference", label: "Its reference", required: true, placeholder: "INC-2026-481203" }]} /></details>}</div></Panel>}
      {mayEdit && !r.data.details && <Panel><details><summary>{isFinal(r.status) ? "Amend this locked record" : "Correct this record"}</summary><ActionForm key={r.version} target={{ action: "record.amend" }} extra={{ id: r.id }} submit="Save correction" fields={[{ name: "title", label: "In a few words", required: true, value: r.title }, { name: "body", label: "Details", type: "long", value: r.body }, { name: "reason", label: "Why is it being changed?", required: true, hint: "Kept in the history with what it said before." }]} /></details></Panel>}
    </div></div></div></>;
}
