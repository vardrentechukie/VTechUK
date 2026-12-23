import { roleLabel, type Role } from "@/domain/access";
import { typeDef } from "@/domain/record-input";
import { whenText } from "@/domain/time";
import { Empty, Head, Panel, State } from "@/components/ui";
import { supportView } from "@/server/admin";
import { orNotFound } from "@/server/page";
import { platformSignedIn } from "@/server/principal";
export default async function Support({ params }: { params: Promise<{ org: string; grant: string }> }) {
  const a = await platformSignedIn(), { org, grant } = await params, v = await orNotFound(supportView(a, org, grant));
  return <><Head tint="lilac" title={`Support session: ${v.grant.legal_name}`}>{v.grant.reason}. Ends {whenText(v.grant.expires_at)}. The organisation can see each time you open this page.</Head><div className="page"><div className="split"><Panel title="Latest records" flush>{v.records.length ? <div className="scroll"><table><thead><tr><th>Reference</th><th>Type</th><th>Changed</th><th>State</th></tr></thead><tbody>{v.records.map((r) => <tr key={r.reference}><td className="mono">{r.reference}</td><td>{typeDef(r.type).label}</td><td>{whenText(r.updated_at)}</td><td><State is={r.status} /></td></tr>)}</tbody></table></div> : <Empty>None.</Empty>}</Panel>
    <div className="stack"><Panel title="Accounts"><dl className="facts">{v.people.map((x) => <div key={x.role} style={{ display: "contents" }}><dt>{roleLabel[x.role as Role]}</dt><dd>{x.active} active, {x.never} without a sign-in</dd></div>)}</dl></Panel><Panel title="Email and alerts"><dl className="facts">{v.outbox.map((x) => <div key={x.channel + x.status} style={{ display: "contents" }}><dt>{x.channel} {x.status}</dt><dd>{x.n}{x.last_error && `. ${x.last_error}`}</dd></div>)}</dl>{!v.outbox.length && <p className="muted">Nothing sent yet.</p>}</Panel></div></div></div></>;
}
