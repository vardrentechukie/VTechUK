import { notFound } from "next/navigation";
import { daysUntil, inText, kindDef, plain } from "@/domain/register-kinds";
import { dateText } from "@/domain/time";
import { ActionForm } from "@/components/form";
import { IntelReason } from "@/components/intel-reason";
import { kindFields } from "@/components/kind-fields";
import { Empty, Head, Panel, State, opts, pounds } from "@/components/ui";
import { listPeople } from "@/server/admin";
import { signedIn } from "@/server/principal";
import { listItems, mayManage } from "@/server/registers";
export async function generateMetadata({ params }: { params: Promise<{ kind: string }> }) { return { title: kindDef((await params).kind)?.plural }; }
export default async function Register({ params, searchParams }: { params: Promise<{ kind: string }>; searchParams: Promise<{ q?: string; status?: string; person?: string }> }) {
  const p = await signedIn(), k = kindDef((await params).kind), q = await searchParams;
  if (!k || !mayManage(p, k)) notFound();
  if (k.group === "Intelligence" && !p.intelOpen) return <><Head title={k.plural} /><div className="page"><IntelReason /></div></>;
  const [rows, people] = await Promise.all([listItems(p, k.id, { text: q.q?.trim(), status: k.statuses.find((s) => s.id === q.status)?.id }), k.person ? listPeople(p) : []]);
  const cols = k.fields.filter((f) => f.key !== k.titleFrom && f.type !== "long" && !["code", "historyFrom"].includes(f.key)).slice(0, 3), now = new Date();
  const late = rows.filter((r) => r.expires_on && !["withdrawn", "closed", "done"].includes(r.status) && daysUntil(r.expires_on, now) < 0).length, first = k.statuses[0], waiting = first.tone === "warn" ? rows.filter((r) => r.status === first.id).length : 0;
  return <><Head title={k.plural} actions={k.id === "checkpoint" && rows.length > 0 && <a className="btn soft" href="/office/patrol-tags">Print tags</a>}>{[`${rows.length} shown`, waiting && `${waiting} ${first.label.toLowerCase()}`, late && `${late} past ${late === 1 ? "its" : "their"} date`].filter(Boolean).join(". ")}.</Head>
    <div className="page"><Panel><details open={Boolean(q.person) || (!rows.length && !q.q && !q.status)}><summary>Add {inText(k.label)}</summary>{k.note && <p className="note" style={{ marginBottom: 14 }}>{k.note}</p>}<ActionForm two target={{ action: "item.create" }} extra={{ kind: k.id }} submit="Save" fields={kindFields(k, { people: opts(people.filter((x) => x.active)), sites: opts(p.sites) }).map((f) => (f.name === "personId" && q.person ? { ...f, value: q.person } : f))} /></details></Panel>
      <form className="filters" method="get"><label className="sr" htmlFor="q">Search</label><input id="q" type="search" name="q" className="input" placeholder="Search" defaultValue={q.q} /><label className="sr" htmlFor="s">State</label><select id="s" name="status" className="input" defaultValue={q.status ?? ""}><option value="">Every state</option>{k.statuses.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select><button className="btn quiet">Show</button></form>
      <Panel flush>{rows.length ? <div className="scroll"><table><thead><tr><th>{k.label}</th>{k.person && <th>Person</th>}{k.site && <th>Site</th>}{cols.map((c) => <th key={c.key} className={c.type === "money" || c.type === "number" ? "num" : ""}>{c.label.replace(" (£)", "")}</th>)}{k.expiry && <th>{k.expiry}</th>}<th>State</th></tr></thead><tbody>{rows.map((r) => <tr key={r.id}><td><a className="main" href={`/office/registers/${k.id}/${r.id}`}>{r.title}</a><div className="mono small muted">{r.reference}</div></td>{k.person && <td>{r.person_name ?? "Nobody"}</td>}{k.site && <td>{r.site_name ?? "Every site"}</td>}{cols.map((c) => { const v = r.data[c.key]; return <td key={c.key} className={c.type === "money" || c.type === "number" ? "num" : ""}>{v === undefined ? "" : c.type === "date" ? dateText(String(v)) : c.type === "money" ? pounds(Math.round(Number(v) * 100)) : plain(c, v)}</td>; })}{k.expiry && <td style={{ whiteSpace: "nowrap" }}>{r.expires_on ? dateText(r.expires_on) : "Not set"}</td>}<td><State is={r.status === "valid" && r.expires_on && daysUntil(r.expires_on, now) < 0 ? "expired" : r.status} kind={k} /></td></tr>)}</tbody></table></div> : <Empty>{q.q || q.status ? "Nothing matches." : k.id === "protect-duty" ? "Nothing here yet." : `No ${inText(k.plural)} yet.`}</Empty>}</Panel></div></>;
}
