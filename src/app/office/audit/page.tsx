import type { Metadata } from "next";
import { whenText } from "@/domain/time";
import { Empty, Head, Panel } from "@/components/ui";
import { auditTrail } from "@/server/admin";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
export const metadata: Metadata = { title: "Audit trail" };
const links: Record<string, string> = { record: "/office/records/", person: "/office/people/", document: "/office/documents/", evidence: "/office/evidence/", pay_run: "/office/payroll/" };
export default async function Audit({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const p = await signedIn(), { q } = await searchParams, rows = await orNotFound(auditTrail(p, { text: q?.trim() }));
  return <><Head tint="grey" title="Audit trail">Nobody can change or delete these entries. Showing the latest {rows.length}.</Head><div className="page"><form className="filters" method="get"><label className="sr" htmlFor="q">Search</label><input id="q" type="search" className="input" name="q" placeholder="Search person or action" defaultValue={q} /><button className="btn quiet">Show</button></form><Panel flush>{rows.length ? <div className="scroll"><table><thead><tr><th>When</th><th>Who</th><th>What</th><th>Detail</th></tr></thead><tbody>{rows.map((a) => <tr key={a.id}><td style={{ whiteSpace: "nowrap" }}>{whenText(a.created_at)}</td><td>{a.who ?? "Vardren"}</td><td>{links[a.target_type] ? <a href={links[a.target_type] + a.target_id}>{a.action.replace(/[._]/g, " ")}</a> : a.action.replace(/[._]/g, " ")}</td><td className="small muted" style={{ overflowWrap: "anywhere", minWidth: 240 }}>{Object.entries(a.detail).filter(([, v]) => v !== "" && v !== null).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join(", ").slice(0, 400)}</td></tr>)}</tbody></table></div> : <Empty>Nothing matches.</Empty>}</Panel></div></>;
}
