import "server-only";
import { roles, type Role } from "@/domain/access";
import { withTenant } from "./db";
import { identityAuth } from "./firebase-admin";

export const sessionCookie = "vardren_session";
const sessionHours = 8;

export type Principal = {
  personId: string;
  organisationId: string;
  subject: string;
  displayName: string;
  role: Role;
  siteIds: string[];
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Turns the session cookie into a principal.
 * Identity Platform: the cookie is a Firebase session cookie, verified server-side. Organisation, role and sites come from
 * custom claims that only an administrator can set (Admin SDK), so the browser cannot choose them.
 * Development only (AUTH_MODE=dev, refused in production): "dev:<orgId>:<subject>:<role>:<siteId,siteId>".
 */
export async function principalFromSession(value: string | undefined): Promise<Principal | null> {
  if (!value) return null;
  if (value.startsWith("dev:")) return devPrincipal(value);
  if (process.env.AUTH_MODE === "dev") return null;

  let claims;
  try {
    claims = await identityAuth().verifySessionCookie(value, true);
  } catch {
    return null;
  }
  const orgId = typeof claims.org_id === "string" ? claims.org_id : "";
  const role = typeof claims.role === "string" && (roles as readonly string[]).includes(claims.role) ? (claims.role as Role) : null;
  const siteIds = Array.isArray(claims.sites) ? claims.sites.filter((s): s is string => typeof s === "string" && uuid.test(s)) : [];
  if (!uuid.test(orgId) || !role) return null;

  const displayName = typeof claims.name === "string" && claims.name.trim() ? claims.name.trim().slice(0, 120) : claims.email ?? "Signed-in user";
  const personId = await upsertPerson(orgId, claims.uid, displayName, role, siteIds);
  return { personId, organisationId: orgId, subject: claims.uid, displayName, role, siteIds };
}

/** Keeps the person row in step with the claims at each sign-in. The row is the actor on every audit event. */
async function upsertPerson(orgId: string, subject: string, displayName: string, role: Role, siteIds: string[]): Promise<string> {
  return withTenant(orgId, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `insert into people (organisation_id, identity_subject, display_name, role, site_ids)
       values ($1, $2, $3, $4, $5::uuid[])
       on conflict (organisation_id, identity_subject)
       do update set display_name = excluded.display_name, role = excluded.role, site_ids = excluded.site_ids
       returning id`,
      [orgId, subject, displayName, role, siteIds],
    );
    return rows[0].id;
  });
}

async function devPrincipal(value: string): Promise<Principal | null> {
  if (process.env.AUTH_MODE !== "dev" || process.env.NODE_ENV === "production") return null;
  const [, orgId, subject, role, sites = ""] = value.split(":");
  if (!uuid.test(orgId ?? "") || !(roles as readonly string[]).includes(role)) return null;
  const siteIds = sites.split(",").filter((s) => uuid.test(s));
  const displayName = `Dev ${subject}`;
  // The person row is created on first use, in the local development database only.
  const personId = await upsertPerson(orgId, subject, displayName, role as Role, siteIds);
  return { personId, organisationId: orgId, subject, displayName, role: role as Role, siteIds };
}

export function sessionExpiryMs(): number {
  return sessionHours * 60 * 60 * 1000;
}

/** Creates a Firebase session cookie from a freshly verified ID token. Used by POST /api/session only. */
export async function createSession(idToken: string): Promise<string> {
  const auth = identityAuth();
  await auth.verifyIdToken(idToken, true);
  return auth.createSessionCookie(idToken, { expiresIn: sessionExpiryMs() });
}

