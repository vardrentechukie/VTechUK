import { notFound } from "next/navigation";
import { typeDef } from "@/domain/record-input";
import { IncidentForm } from "@/components/incident-form";
import { EntryForm } from "@/components/field";
import { signedIn } from "@/server/principal";
import { listShifts } from "@/server/shifts";
import { isRecordType } from "@/server/records";
export default async function Write({ params }: { params: Promise<{ type: string }> }) {
  const { type } = await params;
  const p = await signedIn();
  if (!isRecordType(type) || !typeDef(type).field) notFound();
  const now = new Date(), here = (await listShifts(p, { from: now, to: now, mine: true, statuses: ["on"] }))[0]?.site_id ?? "";
  if (type === "incident") return <><h1>Report an incident</h1><IncidentForm field person={p.id} sites={p.sites} here={here} takesFiles={p.has("evidence")} /></>;
  return <><h1>{typeDef(type).field}</h1><EntryForm here={here} person={p.id} type={type} sites={p.sites} hint={typeDef(type).hint} critical={type === "medical"} files={p.has("evidence")} /></>;
}
