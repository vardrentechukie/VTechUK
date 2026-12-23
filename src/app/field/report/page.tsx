import { recordTypeDefs, type RecordType } from "@/domain/record-input";
import { whenText } from "@/domain/time";
import { State } from "@/components/ui";
import { signedIn } from "@/server/principal";
import { listRecords } from "@/server/records";
export default async function Report() {
  const p = await signedIn();
  const mine = await listRecords(p, { mine: true, limit: 40 });
  const types = (Object.keys(recordTypeDefs) as RecordType[]).filter((t) => "field" in recordTypeDefs[t] && (t !== "intelligence" || p.has("intelligence")));
  return <><h1>What do you need to record?</h1><div className="tiles">{types.map((t) => <a key={t} className={`tile m-${recordTypeDefs[t].tint}`} href={`/field/report/${t}`}>{(recordTypeDefs[t] as { field?: string }).field}</a>)}</div>
    <section className="panel flush"><h2>What you have sent</h2>{mine.length ? <ul className="list">{mine.map((r) => <li key={r.id}><span><a className="strong" href={`/field/records/${r.id}`}>{r.title}</a><span className="small muted" style={{ display: "block" }}><span className="mono">{r.reference}</span>, {whenText(r.occurred_at)}</span></span><State is={r.status} /></li>)}</ul> : <p className="muted" style={{ padding: "0 16px 16px" }}>Nothing yet.</p>}</section></>;
}
