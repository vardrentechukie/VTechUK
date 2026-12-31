import { clientFile } from "@/server/chat-client";
import { fileResponse } from "@/server/evidence";
import { HttpError } from "@/server/errors";
import { route } from "@/server/web";
export const GET = route<{ params: Promise<{ id: string }> }>(async (_req, { params }) => {
  const f = await clientFile((await params).id);
  if (!f) throw new HttpError(404, "Not found");
  return fileResponse("documents", f.object_key, f.filename, f.mime);
});
