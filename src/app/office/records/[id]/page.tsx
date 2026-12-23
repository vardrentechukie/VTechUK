import { isFinal } from "@/domain/lifecycle";
import { typeDef } from "@/domain/record-input";
import { whenText } from "@/domain/time";
import { ActButton, ActionForm } from "@/components/form";
import { Live } from "@/components/live";
import { Head, Panel, State, bytes } from "@/components/ui";
import { Upload } from "@/components/upload";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
import { recordDetail } from "@/server/records";
export default async function RecordPage({ params }: { params: Promise<{ id: string }> }) {
  const p = await signedIn(), { record: r, response, versions, evidence, moves, mayEdit } = await orNotFound(recordDetail(p, (await params).id));
  const mine = r.author_id === p.id;
  return <><Live topics={["records"]} /><Head title={r.title} code={r.reference}>{typeDef(r.type).label}{r.site_name && ` at ${r.site_name}`}. Written by {r.author_name}.</Head>
    <div className="page"><div className="split"><div className="stack">
      {r.sensitivity !== "standard" && <p className="note">Restricted: only people cleared for {r.sensitivity} records can read this, and each time someone does is recorded.</p>}
      <Panel title="What was recorded"><p className="pre">{r.body || "No details were given."}</p></Panel>
      {p.has("evidence") && <Panel title="Evidence" flush>{evidence.length > 0 && <ul className="list">{evidence.map((e) => <li key={e.id}><span><a className="strong" href={`/office/evidence/${e.id}`}>{e.filename}</a><span className="small muted" style={{ display: "block" }}>{e.who}, {whenText(e.created_at)}, {bytes(e.size_bytes)}</span></span><State is={e.status} /></li>)}</ul>}<div style={{ padding: "4px 20px 18px" }}>{(mine || p.can("evidence.manage") || p.can("live.manage")) ? <Upload kind="evidence" target={r.id} label="Add evidence" /> : !evidence.length && <p className="muted">None.</p>}</div></Panel>}
      {response.length > 0 && <Panel title="Response"><ul className="history">{response.map((x, i) => <li key={i}><strong>{x.action}</strong> <span className="muted">{x.who}, {whenText(x.created_at)}</span>{x.note && <div>{x.note}</div>}</li>)}</ul></Panel>}
      <Panel title="History"><ul className="history">{versions.map((v, i) => { const old = versions[i + 1], changed = old && (old.title !== v.title || old.body !== v.body); return <li key={v.version}><strong>{v.who ?? "Vardren"}</strong> <span className="muted">{whenText(v.created_at)}, version {v.version}</span><div>{v.reason}</div>{changed && <details className="small"><summary>What it said before</summary><div className="note">{old.title !== v.title && <p className="strong">{old.title}</p>}<p className="pre">{old.body || "No details."}</p></div></details>}</li>; })}</ul></Panel>
    </div><div className="stack">
      <Panel><div className="stack"><div><State is={r.status} /></div>{moves.map((m) => <ActButton key={m.to} target={{ action: "record.move" }} input={{ id: r.id, to: m.to }} label={m.label} confirm={m.confirm} tone={m.to === "approved" || m.to === "resolved" || m.to === "pending" ? "" : "quiet"} ask={m.to === "rejected" ? { name: "note", label: "What needs changing?" } : undefined} />)}
        {r.status === "pending" && mine && <p className="small muted">Someone else reviews your own records.</p>}
        <dl className="facts small"><dt>Happened</dt><dd>{whenText(r.occurred_at)}</dd><dt>Last change</dt><dd>{whenText(r.updated_at)}</dd><dt>Version</dt><dd>{r.version}</dd>{r.due_at && <><dt>Check-in due</dt><dd>{whenText(r.due_at)}</dd></>}{r.assignee_name && <><dt>Dealing with it</dt><dd>{r.assignee_name}</dd></>}</dl></div></Panel>
      {mayEdit && <Panel><details><summary>{isFinal(r.status) ? "Amend this locked record" : "Correct this record"}</summary><ActionForm key={r.version} target={{ action: "record.amend" }} extra={{ id: r.id }} submit="Save correction" fields={[{ name: "title", label: "In a few words", required: true, value: r.title }, { name: "body", label: "Details", type: "long", value: r.body }, { name: "reason", label: "Why is it being changed?", required: true, hint: "Kept in the history with what it said before." }]} /></details></Panel>}
    </div></div></div></>;
}
