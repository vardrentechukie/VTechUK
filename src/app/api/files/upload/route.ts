import { z } from "zod";
import { parse } from "@/server/action";
import { completeDocument, completeEvidence } from "@/server/evidence";
import { completeAttachment } from "@/server/chat";
import { completeVettingFile } from "@/server/vetting";
import { requirePrincipal } from "@/server/principal";
import { readJson, route } from "@/server/web";
export const POST = route(async (req) => {
  const { id, kind } = parse(z.object({ id: z.uuid(), kind: z.enum(["evidence", "document", "attachment", "vetting"]) }), await readJson(req));
  if (kind === "attachment") return completeAttachment(await requirePrincipal(), id);
  if (kind === "vetting") return completeVettingFile(await requirePrincipal(), id);
  await (kind === "evidence" ? completeEvidence : completeDocument)(await requirePrincipal(), id);
}, true);
