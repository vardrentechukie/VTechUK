import { z } from "zod";
import { parse } from "@/server/action";
import { clientSignOff } from "@/server/clients";
import { HttpError } from "@/server/errors";
import { readJson, route } from "@/server/web";
/** A client signs off a form the security company shares with them. */
export const POST = route(async (req) => {
  const i = parse(z.object({ id: z.uuid(), note: z.string().trim().max(500).default("") }), await readJson(req));
  if (!(await clientSignOff(i.id, i.note))) throw new HttpError(401, "Sign in again");
  return { ok: true };
}, true);
