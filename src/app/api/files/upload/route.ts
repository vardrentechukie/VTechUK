import { z } from "zod";
import { parse } from "@/server/action";
import { completeDocument, completeEvidence } from "@/server/evidence";
import { requirePrincipal } from "@/server/principal";
import { readJson, route } from "@/server/web";
export const POST = route(async (req) => {
  const { id, kind } = parse(z.object({ id: z.uuid(), kind: z.enum(["evidence", "document"]) }), await readJson(req));
  await (kind === "evidence" ? completeEvidence : completeDocument)(await requirePrincipal(), id);
}, true);
