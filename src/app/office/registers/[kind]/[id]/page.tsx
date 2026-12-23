import { daysUntil } from "@/domain/register-kinds";
import { dateText, whenText } from "@/domain/time";
import { ActButton, ActionForm } from "@/components/form";
import { kindFields } from "@/components/kind-fields";
import { Head, Panel, State } from "@/components/ui";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
import { itemDetail } from "@/server/registers";
export default async function Item({ params }: { params: Promise<{ id: string }> }) {
  const p = await signedIn(), { item: i, kind: k, versions, manage, moves } = await orNotFound(itemDetail(p, (await params).id));
  return <><Head title={i.title} code={i.reference}>{k.label}{i.person_name && ` for ${i.person_name}`}{i.site_name && ` at ${i.site_name}`}.</Head><div className="page"><div className="split"><div className="stack">
    <Panel title="Details"><dl className="facts">{k.fields.map((f) => i.data[f.key] !== undefined && <div key={f.key} style={{ display: "contents" }}><dt>{f.label}</dt><dd className={f.type === "long" ? "pre" : ""}>{f.type === "date" ? dateText(String(i.data[f.key])) : i.data[f.key]}</dd></div>)}{k.expiry && <><dt>{k.expiry}</dt><dd>{i.expires_on ? dateText(i.expires_on) : "Not set"}</dd></>}</dl></Panel>
    <Panel title="History"><ul className="history">{versions.map((v) => <li key={v.version}><strong>{v.who ?? "Vardren"}</strong> <span className="muted">{whenText(v.created_at)}, version {v.version}</span><div>{v.reason}</div></li>)}</ul></Panel></div>
    <div className="stack"><Panel><div className="stack"><div><State is={i.status === "valid" && i.expires_on && daysUntil(i.expires_on, new Date()) < 0 ? "expired" : i.status} kind={k} /></div>{moves.map((m) => <ActButton key={m.to} target={{ action: "item.move" }} input={{ id: i.id, to: m.to }} label={m.label} confirm={m.confirm} tone={k.statuses.find((s) => s.id === m.to)?.tone === "good" ? "" : "quiet"} />)}</div></Panel>
      {manage && i.status !== "paid" && <Panel><details><summary>Change the details</summary><ActionForm key={i.version} target={{ action: "item.update" }} extra={{ id: i.id }} submit="Save change" fields={[...kindFields({ ...k, person: false, site: false }, { data: i.data, expires: i.expires_on }), { name: "reason", label: "Why is it being changed?", required: true }]} /></details></Panel>}</div></div></div></>;
}
