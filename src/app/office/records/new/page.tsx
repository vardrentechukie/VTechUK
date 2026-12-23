import { recordTypeDefs, recordTypes, typeDef } from "@/domain/record-input";
import { ActionForm } from "@/components/form";
import { Head, Panel, opts } from "@/components/ui";
import { signedIn } from "@/server/principal";
import { isRecordType } from "@/server/records";
export default async function NewRecord({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const p = await signedIn(), { type: asked } = await searchParams;
  const types = recordTypes.filter((t) => !["lone_worker_check", "assistance_request"].includes(t) && (t !== "intelligence" || p.has("intelligence")) && (!["handover", "control_note"].includes(t) || p.can("live.read")));
  const type = isRecordType(asked) && types.includes(asked) ? asked : "incident";
  return <><Head tint={typeDef(type).tint} title={`New ${recordTypeDefs[type].label.toLowerCase()}`}>{typeDef(type).hint}</Head><div className="page"><nav className="row" aria-label="Type of record">{types.map((t) => <a key={t} className={`btn small ${t === type ? "" : "quiet"}`} href={`?type=${t}`} aria-current={t === type ? "page" : undefined}>{recordTypeDefs[t].label}</a>)}</nav>
    <Panel><div style={{ maxWidth: 680 }}><ActionForm key={type} newId target={{ action: "record.create" }} extra={{ type }} submit="Save" go="/office/records/{id}" fields={[{ name: "title", label: "In a few words", required: true }, { name: "body", label: "Details", type: "long" }, { name: "siteId", label: "Site", type: "select", options: opts(p.sites), required: p.sites.length > 0, value: p.sites[0]?.id },
      ...(type === "incident" || type === "medical" ? [{ name: "priority", label: "How serious is it?", type: "select" as const, value: "normal", options: [{ value: "normal", label: "Routine" }, { value: "high", label: "Serious" }, { value: "critical", label: "Critical: alert the control room" }] }] : [])]} /></div></Panel></div></>;
}
