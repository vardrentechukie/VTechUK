import { notFound } from "next/navigation";
import { roleLabel } from "@/domain/access";
import { registerKinds } from "@/domain/register-kinds";
import { dateText, whenText } from "@/domain/time";
import { ActionForm } from "@/components/form";
import { personFields } from "@/components/person-form";
import { Empty, Head, Panel, State } from "@/components/ui";
import { inTenant } from "@/server/action";
import { allSites, listPeople } from "@/server/admin";
import { signedIn } from "@/server/principal";
import { findItems, mayManage } from "@/server/registers";
import { findShifts } from "@/server/shifts";
export default async function Person({ params }: { params: Promise<{ id: string }> }) {
  const p = await signedIn(), { id } = await params, x = (await listPeople(p)).find((y) => y.id === id);
  if (!x || !(p.can("workforce.manage") || p.can("admin.manage"))) notFound();
  const sites = await allSites(p), now = Date.now();
  const { groups, shifts } = await inTenant(p, async ({ db }) => { const groups = []; for (const k of registerKinds.filter((y) => y.person && mayManage(p, y))) { const rows = (await findItems(db, p, k.id)).filter((i) => i.person_id === id); if (rows.length) groups.push({ k, rows }); } return { groups, shifts: (await findShifts(db, p, { from: new Date(now - 14 * 86_400_000), to: new Date(now + 28 * 86_400_000) })).filter((s) => s.person_id === id) }; });
  return <><Head tint="lavender" title={x.display_name}>{x.job_title || roleLabel[x.role]}. {x.email}</Head><div className="page"><div className="split"><div className="stack">
    {groups.map(({ k, rows }) => <Panel key={k.id} title={k.plural} flush><ul className="list">{rows.map((i) => <li key={i.id}><span><a className="strong" href={`/office/registers/${k.id}/${i.id}`}>{i.title}</a>{i.expires_on && <span className="small muted" style={{ display: "block" }}>{k.expiry} {dateText(i.expires_on)}</span>}</span><State is={i.status} kind={k} /></li>)}</ul></Panel>)}
    <Panel title="Shifts" flush>{shifts.length ? <ul className="list">{shifts.map((s) => <li key={s.id}><span>{s.site_name}<span className="small muted" style={{ display: "block" }}>{whenText(s.starts_at)}</span></span><State is={s.status} /></li>)}</ul> : <Empty>None in the last two or next four weeks.</Empty>}</Panel></div>
    {p.can("admin.manage") && <Panel title="Access"><ActionForm target={{ action: "person.update" }} extra={{ id }} submit="Save access" fields={[...personFields(sites.filter((s) => s.active), x), { name: "active", label: "Works here", type: "check", value: x.active, wide: true, hint: "Untick when they leave. Their access ends at once and their records are kept." }]} /></Panel>}</div></div></>;
}
