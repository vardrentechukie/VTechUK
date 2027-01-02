import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { capabilitiesFor, homeFor, type Capability, type ModuleId, type Role } from "@/domain/access";
import { platformPool, withTenant } from "./db";
import { HttpError, refuse } from "./errors";
import { codesRequired, readSession, sessionHours } from "./identity";
import { wrongWorkspace } from "./tenant/current-tenant";

/** The __Host- prefix makes browsers refuse a cookie set by another vardren.co.uk address or without encryption. */
const live = process.env.NODE_ENV === "production";
export const sessionCookie = live ? "__Host-vardren_session" : "vardren_session";
const cookieRules = { httpOnly: true, sameSite: "lax", secure: live, path: "/" } as const;
export const keepCookie = async (value: string) => void (await cookies()).set(sessionCookie, value, { ...cookieRules, maxAge: sessionHours * 3600 });
export const dropCookie = async () => void (await cookies()).set(sessionCookie, "", { ...cookieRules, maxAge: 0 });

export type Principal = {
  id: string; organisationId: string; session: string; organisationName: string; organisationSlug: string; settings: Record<string, unknown>;
  name: string; email: string; role: Role; can: (c: Capability) => boolean; has: (m: ModuleId) => boolean;
  /** Intelligence is open for this person for now, because they have said why. */ intelOpen: boolean;
  siteIds: string[]; sites: { id: string; name: string }[]; authTime: number;
  /** Whether they may see open shifts and offer their own to colleagues. */ seesOpen: boolean; maySwap: boolean;
  /** Set while they still use a password someone else chose. It stops working then. */ passwordDue: Date | null;
};

/**
 * Cookie to person. The session says who signed in and to which organisation. Everything else (organisation, role, sites, whether they
 * still work here) is read from the database on every request, so removing someone takes effect at once.
 */
export async function principalFromCookie(cookie: string | undefined): Promise<Principal | null> {
  const claims = cookie ? await readSession(cookie) : null;
  if (!claims || claims.realm === "platform") return null;
  return withTenant(claims.realm, async (db) => {
    const person = (await db.query(
      `select p.*, o.legal_name, o.slug, o.modules, o.settings, exists (select 1 from intel_access a where a.person_id = p.id and a.expires_at > now()) as intel_open, l.temporary_until as password_due from people p join organisations o on o.id = p.organisation_id left join logins l on l.person_id = p.id
        where p.active and o.status = 'active' and p.id = $1`, [claims.who])).rows[0];
    if (!person) return null;
    const caps = capabilitiesFor(person.role, person.capabilities);
    if (codesRequired() && !claims.secondFactor) return null; // Every role needs the second step. Older sessions without it end, and the person sets one up at sign-in.
    const wide = person.role === "administrator";
    const sites = (await db.query("select id, name from sites where active and ($1 or id = any($2::uuid[])) order by name", [wide, person.site_ids])).rows;
    return {
      id: person.id, organisationId: claims.realm, session: claims.session, organisationName: person.legal_name, organisationSlug: person.slug, settings: person.settings,
      name: person.display_name, email: person.email, role: person.role, intelOpen: caps.has("intel.use") && person.intel_open, siteIds: sites.map((s: { id: string }) => s.id), sites, authTime: claims.authTime, passwordDue: person.password_due, seesOpen: person.sees_open, maySwap: person.may_swap,
      can: (c) => caps.has(c), has: (m) => person.modules.includes(m),
    };
  });
}

/** For pages: the signed-in person, or the sign-in page. One lookup per request. */
export const signedIn = cache(async (): Promise<Principal> => {
  const p = await principalFromCookie((await cookies()).get(sessionCookie)?.value);
  // A session for one company is never honoured at another company's address.
  if (!p || (await wrongWorkspace(p.organisationId))) redirect("/login");
  return p;
});
/** For API routes: the signed-in person, or 401. */
export async function requirePrincipal(): Promise<Principal> {
  const p = await principalFromCookie((await cookies()).get(sessionCookie)?.value);
  if (!p || (await wrongWorkspace(p.organisationId))) throw new HttpError(401, "Your session has ended. Sign in again.", { code: "signed-out" });
  return p;
}
export function need(p: Principal, capability: Capability, module?: ModuleId): void {
  if (!p.can(capability) || (module && !p.has(module))) throw refuse();
}
/** High-impact actions need a sign-in from the last 15 minutes. */
export function needRecentSignIn(p: { authTime: number }): void {
  if (Date.now() / 1000 - p.authTime > 900) throw new HttpError(403, "For this action, sign in again first.", { code: "reauth" });
}
export { homeFor };

export type PlatformAdmin = { email: string; authTime: number; session: string };
export async function platformAdminFromCookie(cookie: string | undefined): Promise<PlatformAdmin | null> {
  if (process.env.SURFACE !== "platform" && process.env.SURFACE !== "all") return null;
  const claims = cookie ? await readSession(cookie) : null;
  if (claims?.realm !== "platform") return null;
  if (codesRequired() && !claims.secondFactor) return null;
  const { rows } = await platformPool().query("select email from platform_admins where active and email = $1", [claims.who]);
  return rows[0] ? { email: rows[0].email, authTime: claims.authTime, session: claims.session } : null;
}
export const platformSignedIn = cache(async (): Promise<PlatformAdmin> => {
  const admin = await platformAdminFromCookie((await cookies()).get(sessionCookie)?.value);
  if (!admin) redirect("/login?platform=1");
  return admin;
});
