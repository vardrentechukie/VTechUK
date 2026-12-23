import { notFound } from "next/navigation";
import { typeDef } from "@/domain/record-input";
import { EntryForm } from "@/components/field";
import { signedIn } from "@/server/principal";
import { listShifts } from "@/server/shifts";
import { isRecordType } from "@/server/records";
export default async function Write({ params }: { params: Promise<{ type: string }> }) {
  const { type } = await params;
  const p = await signedIn();
  if (!isRecordType(type) || !typeDef(type).field) notFound();
  const now = new Date(), here = (await listShifts(p, { from: now, to: now, mine: true, statuses: ["on"] }))[0]?.site_id ?? "";
  return <><h1>{typeDef(type).field}</h1><EntryForm here={here} person={p.id} type={type} sites={p.sites} hint={typeDef(type).hint} critical={type === "incident" || type === "medical"} files={p.has("evidence")} /></>;
}
