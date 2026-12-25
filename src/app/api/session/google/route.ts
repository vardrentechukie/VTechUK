import { z } from "zod";
import { limit, parse } from "@/server/action";
import { appPool, platformPool, withTenant } from "@/server/db";
import { HttpError } from "@/server/errors";
import { googlePerson, setting } from "@/server/google";
import { joinGoogle } from "@/server/identity";
import { callerAddress, readJson, route } from "@/server/web";

const unknown = () => new HttpError(403, "No Vardren account here uses that Google address. Check the organisation code, or ask your administrator to invite it.");
/**
 * Runs before Identity Platform is asked. It proves the Google address, checks that someone here was invited with it, and joins the two.
 * Without this, Identity Platform refuses Google for any company address that already has a password, and makes an empty account for a stranger.
 */
export const POST = route(async (req) => {
  await limit(`session:${callerAddress(req)}`, 60, 300, process.env.SURFACE === "platform" ? platformPool() : appPool());
  const { org, credential } = parse(z.object({ org: z.string().trim().toLowerCase().max(60).nullable(), credential: z.string().min(10).max(8000) }), await readJson(req));
  if (!setting("GOOGLE_CLIENT_ID")) throw new HttpError(409, "Google sign-in is not switched on here yet. Use your password.");
  const who = await googlePerson(credential);
  if (org === null) {
    if (process.env.SURFACE !== "platform" && process.env.SURFACE !== "all") throw unknown();
    if (!(await platformPool().query("select 1 from platform_admins where active and email = $1", [who.email])).rowCount) throw unknown();
    await joinGoogle(null, null, who);
    return { tenant: null };
  }
  const o = (await appPool().query("select id, identity_tenant_id, status from organisation_for_slug($1)", [org])).rows[0] as { id: string; identity_tenant_id: string | null; status: string } | undefined;
  if (!o?.identity_tenant_id || o.status !== "active") throw unknown();
  const person = await withTenant(o.id, async (db) => (await db.query("select identity_subject from people where active and email = $1", [who.email])).rows[0] as { identity_subject: string | null } | undefined);
  if (!person?.identity_subject) throw unknown();
  await joinGoogle(o.identity_tenant_id, person.identity_subject, who);
  return { tenant: o.identity_tenant_id };
}, true);
