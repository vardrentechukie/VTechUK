import { grading, statementDeclaration } from "@/domain/grading";
import { recordTypeDefs, recordTypes, typeDef } from "@/domain/record-input";
import { IncidentForm } from "@/components/incident-form";
import { ActionForm } from "@/components/form";
import { Head, Panel, opts } from "@/components/ui";
import { whenText } from "@/domain/time";
import { listTypes } from "@/server/incidents";
import { messageFor } from "@/server/chat";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
import { isRecordType } from "@/server/records";
export default async function NewRecord({ searchParams }: { searchParams: Promise<{ type?: string; message?: string; about?: string }> }) {
  const p = await signedIn(), { type: asked, message, about: abt } = await searchParams, about = abt && /^[0-9a-f-]{36}$/.test(abt) ? abt : undefined, from = message ? await orNotFound(messageFor(p, message)) : null;
  const types = recordTypes.filter((t) => !["lone_worker_check", "assistance_request"].includes(t) && (t !== "intelligence" || p.has("intelligence")) && (!["handover", "control_note"].includes(t) || p.can("live.read")));
  const type = isRecordType(asked) && types.includes(asked) ? asked : "incident";
  const words = from ? `Message from ${from.author}, ${whenText(from.created_at)}:\n${from.body}` : undefined, site = p.siteIds.find((s) => s === from?.siteId) ?? "";
  return <><Head title={type === "incident" ? "Report an incident" : `New ${recordTypeDefs[type].label.toLowerCase()}`}>{typeDef(type).hint}</Head><div className="page"><nav className="pills" aria-label="Type of record">{types.map((t) => <a key={t} href={`?type=${t}${message ? `&message=${message}` : ""}`} aria-current={t === type ? "page" : undefined}>{recordTypeDefs[t].label}</a>)}</nav>
    {type === "incident" ? <Panel><IncidentForm types={await listTypes(p)} person={p.id} sites={p.sites} here={site} takesFiles={p.has("evidence")} body={words} /></Panel> :
    <Panel><div style={{ maxWidth: 680 }}><ActionForm key={type} newId target={{ action: "record.create" }} extra={{ type, ...(about && { aboutId: about }) }} submit="Save" go="/office/records/{id}" fields={[{ name: "title", label: "In a few words", required: true, value: from?.body.split("\n")[0].slice(0, 120) }, { name: "body", label: "Details", type: "long", value: words }, { name: "siteId", label: "Site", type: "select", options: opts(p.sites), required: p.sites.length > 0, value: p.siteIds.find((s) => s === from?.siteId) ?? p.sites[0]?.id },
      ...(type === "intelligence" ? ([["source", "How reliable is the source?"], ["information", "How is it known?"], ["handling", "Who may have it?"]] as const).map(([k, label]) => ({ name: `grading.${k}`, label, type: "select" as const, required: true, options: grading[k].map(([value, label]) => ({ value, label })) })) : []),
      ...(type === "statement" ? [{ name: "declaration.agree", label: "Sign this as a formal witness statement", type: "check" as const, wide: true, hint: statementDeclaration }, { name: "declaration.name", label: "Your full name, if you are signing it" }] : []),
      ...(type === "medical" ? [{ name: "priority", label: "How serious is it?", type: "select" as const, value: "normal", options: [{ value: "normal", label: "Routine" }, { value: "high", label: "Serious" }, { value: "critical", label: "Critical: alert the control room" }] }] : [])]} /></div></Panel>}</div></>;
}
