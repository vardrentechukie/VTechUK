import { openAttachment } from "@/server/chat";
import { fileResponse } from "@/server/evidence";
import { requirePrincipal } from "@/server/principal";
import { route } from "@/server/web";
/** A chat attachment, only once the virus check has passed it. */
export const GET = route<{ params: Promise<{ id: string }> }>(async (_req, { params }) => {
  const f = await openAttachment(await requirePrincipal(), (await params).id);
  return fileResponse("documents", f.object_key, f.filename, f.mime);
});
