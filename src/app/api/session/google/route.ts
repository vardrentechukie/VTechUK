import { z } from "zod";
import { limit, parse } from "@/server/action";
import { HttpError } from "@/server/errors";
import { organisationForRequest } from "@/server/tenant/current-tenant";
import { googlePerson } from "@/server/google";
import { googleOn, withGoogle } from "@/server/identity";
import { answer, callerAddress, deviceOf, limitPool, readJson, route } from "@/server/web";
export const POST = route(async (req) => {
  await limit(`session:${callerAddress(req)}`, 60, 300, limitPool());
  const { org, credential } = parse(z.object({ org: z.string().trim().max(60).nullable(), credential: z.string().min(10).max(8000) }), await readJson(req));
  if (!googleOn()) throw new HttpError(409, "Google sign-in is not switched on here yet. Use your password.");
  // Single sign-on is for the platform console only. Company accounts sign in with their organisation code, email and password.
  if (org !== null || (await organisationForRequest(null)) !== null) throw new HttpError(403, "Sign in with your organisation code, email and password.");
  return answer(await withGoogle(null, await googlePerson(credential), deviceOf(req)));
}, true);
