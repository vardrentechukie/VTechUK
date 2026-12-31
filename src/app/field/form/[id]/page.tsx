import { notFound } from "next/navigation";
import { FormFill } from "@/components/form-fill";
import { formsForMe } from "@/server/forms";
import { signedIn } from "@/server/principal";
import { listShifts } from "@/server/shifts";
export default async function FillPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params, p = await signedIn(), form = (await formsForMe(p)).find((f) => f.id === id);
  if (!form) notFound();
  const now = new Date(), here = (await listShifts(p, { from: now, to: now, mine: true, statuses: ["on"] }))[0]?.site_id ?? "";
  return <><h1>{form.name}</h1><FormFill person={p.id} form={form} sites={p.sites} here={here} /></>;
}
