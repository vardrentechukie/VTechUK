import { notFound } from "next/navigation";
import { modules } from "@/domain/access";
import { whenText } from "@/domain/time";
import { ActionForm } from "@/components/form";
import { Head, Panel } from "@/components/ui";
import { platformHome } from "@/server/admin";
import { platformSignedIn } from "@/server/principal";
export default async function Org({ params }: { params: Promise<{ id: string }> }) {
  await platformSignedIn();
  const { id } = await params, o = (await platformHome()).organisations.find((x) => x.id === id);
  if (!o) notFound();
  return <><Head tint="yellow" title={o.legal_name} code={o.slug}>Added {whenText(o.created_at)}.</Head><div className="page"><Panel title="Plan and access"><div style={{ maxWidth: 560 }}><ActionForm target={{ action: "org.update", platform: true }} extra={{ id }} submit="Save" fields={[{ name: "status", label: "State", type: "select", required: true, value: o.status, options: [{ value: "active", label: "Active" }, { value: "suspended", label: "Suspended: nobody there can sign in" }], hint: "Suspending also stops lone-worker alerts. Agree it with the organisation first." }, { name: "plan", label: "Plan", type: "select", required: true, value: o.plan, options: ["trial", "standard", "enterprise"].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) })) }, { name: "modules", label: "Modules", type: "checks", value: o.modules, options: modules.map(([value, label]) => ({ value, label })) }]} /></div></Panel></div></>;
}
