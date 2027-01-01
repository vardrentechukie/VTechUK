import { fileResponse } from "@/server/evidence";
import { requirePrincipal } from "@/server/principal";
import { openVettingFile } from "@/server/vetting";
import { route } from "@/server/web";
/**
 * A vetting document, once the virus check has passed it, for someone who says why they need it. Sent as a form, so the reason stays out
 * of addresses and logs; it is kept with who opened it.
 */
export const POST = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const form = await req.formData();
  const f = await openVettingFile(await requirePrincipal(), (await params).id, String(form.get("reason") ?? ""));
  return fileResponse("documents", f.object_key, f.filename, f.mime);
}, true);
