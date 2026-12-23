import { whenText } from "@/domain/time";
import { ShareForm } from "@/components/share-form";
import { Head, Panel, State, bytes } from "@/components/ui";
import { CheckIntegrity } from "@/components/upload";
import { evidenceDetail } from "@/server/evidence";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
export default async function EvidencePage({ params }: { params: Promise<{ id: string }> }) {
  const p = await signedIn(), { evidence: e, record: r, history } = await orNotFound(evidenceDetail(p, (await params).id)), ok = e.status === "verified";
  return <><Head tint="peach" title={e.filename} actions={ok && <a className="btn" href={`/api/files/evidence/${e.id}`}>Open file</a>}>Evidence for <a href={`/office/records/${r.id}`}>{r.reference}</a></Head><div className="page"><div className="split"><div className="stack">
    <Panel title="Custody"><ul className="history">{history.map((h, i) => <li key={i}><strong>{h.action}</strong> <span className="muted">{whenText(h.created_at)}{h.who && `, ${h.who}`}</span>{h.detail && <div className="small" style={{ overflowWrap: "anywhere" }}>{h.detail}</div>}</li>)}</ul></Panel></div>
    <div className="stack"><Panel><div className="stack"><div><State is={e.status} /></div><dl className="facts small"><dt>From</dt><dd>{e.who}</dd><dt>Received</dt><dd>{whenText(e.created_at)}</dd><dt>Size</dt><dd>{bytes(e.size_bytes)}</dd><dt>Type</dt><dd>{e.mime}</dd><dt>SHA-256</dt><dd className="mono">{e.sha256}</dd></dl>{ok && p.can("evidence.manage") && <CheckIntegrity id={e.id} />}</div></Panel>
      {ok && p.can("evidence.manage") && <Panel><details><summary>Share outside the organisation</summary><p className="small muted" style={{ marginBottom: 12 }}>A second person has to approve it.</p><ShareForm kind="evidence" targetId={e.id} /></details></Panel>}</div></div></div></>;
}
