import { z } from "zod";
import { cookies } from "next/headers";
import { limit, parse } from "@/server/action";
import { HttpError } from "@/server/errors";
import { organisationForRequest } from "@/server/tenant/current-tenant";
import { devMode, devSession, endSession, withPassword } from "@/server/identity";
import { dropCookie, homeFor, keepCookie, platformAdminFromCookie, principalFromCookie, sessionCookie } from "@/server/principal";
import { answer, callerAddress, deviceOf, limitPool, readJson, route } from "@/server/web";

const org = z.string().trim().max(60).nullable(), email = z.string().trim().max(254);
export const POST = route(async (req) => {
  await limit(`session:${callerAddress(req)}`, 60, 300, limitPool());
  const input = parse(z.union([z.object({ org, email, password: z.string().min(1).max(1000) }), z.object({ dev: z.object({ org, email }) })]), await readJson(req));
  if ("password" in input) return answer(await withPassword(await organisationForRequest(input.org), input.email, input.password, deviceOf(req)));
  if (!devMode()) throw new HttpError(400, "Sign in again");
  const devOrg = await organisationForRequest(input.dev.org);
  const cookie = devSession(devOrg, input.dev.email), p = devOrg === null ? null : await principalFromCookie(cookie);
  if (!p && !(devOrg === null && (await platformAdminFromCookie(cookie)))) throw new HttpError(403, "This account cannot use Vardren. Ask your administrator.");
  await keepCookie(cookie);
  return { home: !p ? "/platform" : p.passwordDue ? "/office/password" : homeFor(p.role) };
}, true);

export const DELETE = route(async () => {
  const cookie = (await cookies()).get(sessionCookie)?.value;
  await dropCookie();
  if (cookie) await endSession(cookie);
}, true);
