import { z } from "zod";
import { cookies } from "next/headers";
import { limit, parse } from "@/server/action";
import { appPool, platformPool } from "@/server/db";
import { HttpError } from "@/server/errors";
import { devMode, devSession, endSession, openSession, readSession, sessionHours } from "@/server/identity";
import { homeFor, platformAdminFromCookie, principalFromCookie, sessionCookie } from "@/server/principal";
import { checkClock } from "@/server/passwords";
import { callerAddress, readJson, route } from "@/server/web";

const isPlatform = () => process.env.SURFACE === "platform" || process.env.SURFACE === "all";
const pool = () => (process.env.SURFACE === "platform" ? platformPool() : appPool());

/** Which Identity Platform tenant an organisation code signs in to. Unknown codes get an answer of the same shape. */
export const GET = route(async (req) => {
  await limit(`org:${callerAddress(req)}`, 60, 300, pool());
  const slug = (new URL(req.url).searchParams.get("org") ?? "").trim().toLowerCase();
  const row = (await appPool().query("select identity_tenant_id from organisation_for_slug($1)", [slug])).rows[0];
  return { tenant: row?.identity_tenant_id ?? "unknown" };
});

const body = z.object({ idToken: z.string().max(8000).optional(), dev: z.object({ org: z.string().nullable(), email: z.string() }).optional() });
export const POST = route(async (req) => {
  await limit(`session:${callerAddress(req)}`, 60, 300, pool());
  const input = parse(body, await readJson(req));
  let cookie: string;
  if (input.dev && devMode()) cookie = devSession(input.dev.org, input.dev.email);
  else if (input.idToken) cookie = await openSession(input.idToken).catch((error: { code?: string; message?: string }) => {
    if (error instanceof HttpError) throw error;
    // Said plainly to the person, and exactly in the log. The token itself is never logged.
    console.error("a session could not be opened:", error.code ?? error.message);
    throw new HttpError(401, "That sign-in did not work. Try again.");
  });
  else throw new HttpError(400, "Sign in again");

  const claims = await readSession(cookie);
  let home: string | null = null;
  if (claims && !claims.tenantId && isPlatform()) {
    if (process.env.REQUIRE_MFA === "1" && !claims.secondFactor) throw new HttpError(403, "Set up your authenticator app to continue.", { code: "mfa-required" });
    // First sign-in ties the listed email to this one account.
    if (claims.subject && claims.emailVerified) await platformPool().query("update platform_admins set identity_subject = $2 where email = $1 and active and identity_subject is null", [claims.email, claims.subject]);
    home = (await platformAdminFromCookie(cookie)) ? "/platform" : null;
  } else if (claims) {
    await checkClock(claims);
    const p = await principalFromCookie(cookie, false);
    if (p && process.env.REQUIRE_MFA === "1" && p.role !== "officer" && !claims.secondFactor) throw new HttpError(403, "Set up your authenticator app to continue.", { code: "mfa-required" });
    home = p && (p.passwordDue ? "/office/password" : homeFor(p.role));
  }
  if (!home) throw new HttpError(403, "This account cannot use Vardren. Ask your administrator.");
  (await cookies()).set(sessionCookie, cookie, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: sessionHours * 3600 });
  return { home };
}, true);

export const DELETE = route(async () => {
  const jar = await cookies(), cookie = jar.get(sessionCookie)?.value;
  jar.delete(sessionCookie);
  if (cookie) await endSession(cookie);
}, true);
