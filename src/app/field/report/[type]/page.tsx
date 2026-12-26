import { notFound } from "next/navigation";
import { typeDef } from "@/domain/record-input";
import { IncidentForm } from "@/components/incident-form";
import { EntryForm } from "@/components/field";
import { listTypes } from "@/server/incidents";
import { signedIn } from "@/server/principal";
import { listShifts } from "@/server/shifts";
import { isRecordType } from "@/server/records";
export default async function Write({ params, searchParams }: { params: Promise<{ type: string }>; searchParams: Promise<{ about?: string }> }) {
  const { type } = await params;
  const p = await signedIn();
  if (!isRecordType(type) || !typeDef(type).field) notFound();
  const { about } = await searchParams, now = new Date(), here = (await listShifts(p, { from: now, to: now, mine: true, statuses: ["on"] }))[0]?.site_id ?? "";
  if (type === "incident") return <><h1>Report an incident</h1><IncidentForm types={await listTypes(p)} field person={p.id} sites={p.sites} here={here} takesFiles={p.has("evidence")} /></>;
  return <><h1>{typeDef(type).field}</h1><EntryForm about={/^[0-9a-f-]{36}$/.test(about ?? "") ? about : undefined} here={here} person={p.id} type={type} sites={p.sites} hint={typeDef(type).hint} critical={type === "medical"} files={p.has("evidence")} /></>;
}
