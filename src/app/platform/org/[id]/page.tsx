import { notFound } from "next/navigation";
import { modules } from "@/domain/access";
import { whenText } from "@/domain/time";
import { ActionForm } from "@/components/form";
import { Head, Panel } from "@/components/ui";
import { platformHome } from "@/server/admin";
import { firstAdministrator } from "@/server/passwords";
import { platformSignedIn } from "@/server/principal";
export default async function Org({ params }: { params: Promise<{ id: string }> }) {
  await platformSignedIn();
  const { id } = await params, o = (await platformHome()).organisations.find((x) => x.id === id);
  if (!o) notFound();
  const first = await firstAdministrator(id);
  return <><Head title={o.legal_name} code={o.slug}>Added {whenText(o.created_at)}.</Head><div className="page stack">{first && <Panel title="First administrator"><div className="stack" style={{ maxWidth: 560 }}><p>{first.name}, {first.email}. {first.due_at ? first.over ? "Their temporary password ran out before they changed it." : `Their temporary password works until ${whenText(first.due_at)}. They have not chosen their own yet.` : "They have not signed in yet."}</p><ActionForm target={{ action: "org.password", platform: true }} extra={{ org: id }} submit="Set temporary password" saved="Set. It works for 24 hours." fields={[{ name: "password", label: first.due_at ? "New temporary password" : "Temporary password", required: true, hint: "At least 12 characters. Give it to them yourself, as it is never emailed." }]} /></div></Panel>}<Panel title="Plan and access"><div style={{ maxWidth: 560 }}><ActionForm target={{ action: "org.update", platform: true }} extra={{ id }} submit="Save" fields={[{ name: "status", label: "State", type: "select", required: true, value: o.status, options: [{ value: "active", label: "Active" }, { value: "suspended", label: "Suspended: nobody there can sign in" }], hint: "Suspending also stops lone-worker alerts. Agree it with the organisation first." }, { name: "plan", label: "Plan", type: "select", required: true, value: o.plan, options: ["trial", "standard", "enterprise"].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) })) }, { name: "seatLimit", label: "Most active people", type: "number", value: o.seat_limit?.toString(), hint: "Leave empty for no limit." }, { name: "siteLimit", label: "Most sites in use", type: "number", value: o.site_limit?.toString() }, { name: "modules", label: "Modules", type: "checks", value: o.modules, options: modules.map(([value, label]) => ({ value, label })) }]} /></div></Panel></div></>;
}
