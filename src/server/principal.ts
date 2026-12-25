import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { capabilitiesFor, type Capability, type ModuleId, type Role } from "@/domain/access";
import { appPool, platformPool, withTenant } from "./db";
import { HttpError, refuse } from "./errors";
import { readSession } from "./identity";

export const sessionCookie = "vardren_session";

export type Principal = {
  id: string; organisationId: string; tenantId: string | null; organisationName: string; organisationSlug: string; settings: Record<string, unknown>;
  name: string; email: string; role: Role; can: (c: Capability) => boolean; has: (m: ModuleId) => boolean;
  /** Intelligence is open for this person for now, because they have said why. */ intelOpen: boolean;
  siteIds: string[]; sites: { id: string; name: string }[]; authTime: number;
  /** Set while they still use a password someone else chose. It stops working then. */ passwordDue: Date | null;
};

/**
 * Cookie to person. Identity Platform proves who signed in and to which tenant. Everything else (organisation, role, sites, whether they
 * still work here) is read from the database on every request, so removing someone takes effect at once.
 */
export async function principalFromCookie(cookie: string | undefined, checkSecondFactor = true): Promise<Principal | null> {
  const claims = cookie ? await readSession(cookie) : null;
  if (!claims?.tenantId) return null;
  const dev = claims.tenantId.startsWith("dev:");
  const { rows } = await appPool().query<{ id: string; status: string }>(
    dev ? "select id, status from organisation_for_slug($1)" : "select id, status from organisation_for_tenant($1)",
    [dev ? claims.tenantId.slice(4) : claims.tenantId],
  );
  const org = rows[0];
  if (!org || org.status !== "active") return null;
  return withTenant(org.id, async (db) => {
    const person = (await db.query(
      `select p.*, o.legal_name, o.slug, o.modules, o.settings, exists (select 1 from intel_access a where a.person_id = p.id and a.expires_at > now()) as intel_open, t.due_at as password_due from people p join organisations o on o.id = p.organisation_id left join temporary_passwords t on t.person_id = p.id
        where p.active and (t.due_at is null or t.due_at > now()) and ${dev ? "p.email = $1" : "p.identity_subject = $1"}`, [dev ? claims.email : claims.subject])).rows[0];
    if (!person) return null;
    const caps = capabilitiesFor(person.role, person.capabilities);
    if (checkSecondFactor && process.env.REQUIRE_MFA === "1" && !claims.secondFactor && person.role !== "officer") return null;
    const wide = person.role === "administrator";
    const sites = (await db.query("select id, name from sites where active and ($1 or id = any($2::uuid[])) order by name", [wide, person.site_ids])).rows;
    return {
      id: person.id, organisationId: org.id, tenantId: dev ? null : claims.tenantId, organisationName: person.legal_name, organisationSlug: person.slug, settings: person.settings,
      name: person.display_name, email: person.email, role: person.role, intelOpen: caps.has("intel.use") && person.intel_open, siteIds: sites.map((s: { id: string }) => s.id), sites, authTime: claims.authTime, passwordDue: person.password_due,
      can: (c) => caps.has(c), has: (m) => person.modules.includes(m),
    };
  });
}

/** For pages: the signed-in person, or the sign-in page. One lookup per request. */
export const signedIn = cache(async (): Promise<Principal> => {
  const p = await principalFromCookie((await cookies()).get(sessionCookie)?.value);
  if (!p) redirect("/login");
  return p;
});
/** For API routes: the signed-in person, or 401. */
export async function requirePrincipal(): Promise<Principal> {
  const p = await principalFromCookie((await cookies()).get(sessionCookie)?.value);
  if (!p) throw new HttpError(401, "Your session has ended. Sign in again.", { code: "signed-out" });
  return p;
}
export function need(p: Principal, capability: Capability, module?: ModuleId): void {
  if (!p.can(capability) || (module && !p.has(module))) throw refuse();
}
/** High-impact actions need a sign-in from the last 15 minutes. */
export function needRecentSignIn(p: { authTime: number }): void {
  if (Date.now() / 1000 - p.authTime > 900) throw new HttpError(403, "For this action, sign in again first.", { code: "reauth" });
}
export const homeFor = (role: Role) => (role === "officer" ? "/field" : role === "controller" ? "/control" : "/office");

export type PlatformAdmin = { email: string; authTime: number };
export async function platformAdminFromCookie(cookie: string | undefined): Promise<PlatformAdmin | null> {
  if (process.env.SURFACE !== "platform" && process.env.SURFACE !== "all") return null;
  const claims = cookie ? await readSession(cookie) : null;
  if (!claims || claims.tenantId || !claims.email || !claims.emailVerified) return null;
  if (process.env.REQUIRE_MFA === "1" && !claims.secondFactor) return null;
  const { rows } = await platformPool().query("select email from platform_admins where active and email = $1 and ($2 = '' or identity_subject = $2)", [claims.email, claims.subject]);
  return rows[0] ? { email: rows[0].email, authTime: claims.authTime } : null;
}
export const platformSignedIn = cache(async (): Promise<PlatformAdmin> => {
  const admin = await platformAdminFromCookie((await cookies()).get(sessionCookie)?.value);
  if (!admin) redirect("/login?platform=1");
  return admin;
});
