import { BadgeAlert } from "lucide-react";
import { recordTypeDefs, type RecordType } from "@/domain/record-input";
import { whenText } from "@/domain/time";
import { typeIcons } from "@/components/record-feed";
import { State } from "@/components/ui";
import { signedIn } from "@/server/principal";
import { listRecords } from "@/server/records";
import { formsForMe } from "@/server/forms";
import { ClipboardCheck } from "lucide-react";
export default async function Report() {
  const p = await signedIn();
  const [mine, forms] = await Promise.all([listRecords(p, { mine: true, limit: 40 }), formsForMe(p)]);
  const types = (Object.keys(recordTypeDefs) as RecordType[]).filter((t) => "field" in recordTypeDefs[t] && (t !== "intelligence" || p.has("intelligence")));
  return <><h1>What do you need to record?</h1><a className="tile first" href="/field/report/incident"><BadgeAlert aria-hidden /><span>Report an incident<small>Theft, trespass, damage and anything else</small></span></a><div className="tiles icons">{types.filter((t) => t !== "incident").map((t) => { const Icon = typeIcons[t]; return <a key={t} className="tile" href={`/field/report/${t}`}><Icon aria-hidden />{(recordTypeDefs[t] as { field?: string }).field}</a>; })}</div>
    {forms.length > 0 && <section className="panel flush"><h2>Checks and inspections</h2><ul className="list">{forms.map((f) => <li key={f.id}><a className="row strong" style={{ gap: 10 }} href={`/field/form/${f.id}`}><ClipboardCheck aria-hidden size={20} />{f.name}</a><span className="small muted">{f.questions.length} questions</span></li>)}</ul></section>}
    <section className="panel flush"><h2>What you have sent</h2>{mine.length ? <ul className="list">{mine.map((r) => <li key={r.id}><span><a className="strong" href={`/field/records/${r.id}`}>{r.title}</a><span className="small muted" style={{ display: "block" }}><span className="mono">{r.reference}</span>, {whenText(r.occurred_at)}</span></span><State is={r.status} /></li>)}</ul> : <p className="muted" style={{ padding: "0 16px 16px" }}>Nothing yet.</p>}</section></>;
}
