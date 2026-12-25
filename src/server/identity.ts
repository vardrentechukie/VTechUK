import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { appPool, withTenant } from "./db";
import { HttpError } from "./errors";
import { allowGoogle, serviceToken, type GooglePerson } from "./google";

/** Development sign-in exists only outside production builds, and only when switched on. */
export const devMode = () => process.env.AUTH_MODE === "dev" && process.env.NODE_ENV !== "production";

/** Identity Platform through the service's own identity (Application Default Credentials). No key files. */
export function identity() {
  // With the emulator set, tokens are not signed. That must never happen on Cloud Run.
  if (process.env.K_SERVICE && process.env.FIREBASE_AUTH_EMULATOR_HOST) throw new Error("FIREBASE_AUTH_EMULATOR_HOST must not be set on Cloud Run");
  if (getApps().length === 0) initializeApp({ projectId: process.env.GCP_PROJECT_ID });
  return getAuth();
}
/** Company accounts live in one Identity Platform tenant per organisation. Platform staff live outside any tenant. */
export const authFor = (tenantId: string | null) => (tenantId ? identity().tenantManager().authForTenant(tenantId) : identity());

export type SessionClaims = { subject: string; email: string; tenantId: string | null; emailVerified: boolean; authTime: number; secondFactor: boolean };
export const sessionHours = 8;

/** Reads which tenant a cookie says it is for, so it can be checked by that tenant. The check itself proves the claim. */
function claimedTenant(jwt: string): string | null {
  try {
    const payload = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8"));
    return typeof payload.firebase?.tenant === "string" ? payload.firebase.tenant : null;
  } catch {
    return null;
  }
}

/**
 * Company sessions are kept here, because Google answers UNSUPPORTED_TENANT_OPERATION when asked for a session cookie for a tenant's account.
 * Its emulator does not, so tests alone will not show it. The cookie names the organisation, so that row security can find the row.
 */
const ownCookie = /^own\.([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$/;
const hashed = (secret: string) => createHash("sha256").update(secret).digest("hex");
async function keepSession(claims: { uid: string; email?: string; email_verified?: boolean; auth_time: number; firebase: { sign_in_second_factor?: string } }, tenantId: string): Promise<string> {
  const org = (await appPool().query("select id from organisation_for_tenant($1)", [tenantId])).rows[0]?.id as string | undefined;
  if (!org) throw new HttpError(403, "This account cannot use Vardren. Ask your administrator.");
  const secret = randomBytes(32).toString("base64url");
  await withTenant(org, async (db) => {
    await db.query("delete from company_sessions where expires_at < now()");
    await db.query("insert into company_sessions (token_hash, organisation_id, tenant_id, subject, email, email_verified, second_factor, auth_time, expires_at) values ($1, $2, $3, $4, $5, $6, $7, $8, now() + make_interval(hours => $9))",
      [hashed(secret), org, tenantId, claims.uid, (claims.email ?? "").toLowerCase(), claims.email_verified === true, Boolean(claims.firebase.sign_in_second_factor), claims.auth_time, sessionHours]);
  });
  return `own.${org}.${secret}`;
}
async function keptSession(cookie: string): Promise<SessionClaims | null> {
  const [, org, secret] = ownCookie.exec(cookie) ?? [];
  if (!org) return null;
  const s = await withTenant(org, async (db) => (await db.query("select * from company_sessions where token_hash = $1 and expires_at > now()", [hashed(secret)])).rows[0]);
  if (!s) return null;
  // The same check Google's library makes on its own cookies: switched off, or signed out everywhere since.
  const user = await authFor(s.tenant_id).getUser(s.subject).catch((error: { code?: string }) => { if (error.code === "auth/user-not-found") return null; throw error; });
  if (!user || user.disabled || (user.tokensValidAfterTime && Number(s.auth_time) * 1000 < Date.parse(user.tokensValidAfterTime))) return null;
  return { subject: s.subject, email: s.email, tenantId: s.tenant_id, emailVerified: s.email_verified, authTime: Number(s.auth_time), secondFactor: s.second_factor };
}
/** Signing out ends the session itself, so a copy of the cookie is worth nothing. */
export async function endSession(cookie: string): Promise<void> {
  const [, org, secret] = ownCookie.exec(cookie) ?? [];
  if (org) await withTenant(org, (db) => db.query("delete from company_sessions where token_hash = $1", [hashed(secret)]));
}

export async function openSession(idToken: string): Promise<string> {
  const tenantId = claimedTenant(idToken), auth = authFor(tenantId);
  const claims = await auth.verifyIdToken(idToken, true);
  if (Date.now() / 1000 - claims.auth_time > 300) throw new HttpError(401, "Sign in again");
  if (tenantId) return keepSession(claims, tenantId);
  return auth.createSessionCookie(idToken, { expiresIn: sessionHours * 3_600_000 });
}

export async function readSession(cookie: string): Promise<SessionClaims | null> {
  if (cookie.startsWith("dev.")) {
    if (!devMode()) return null;
    try {
      const v = JSON.parse(Buffer.from(cookie.slice(4), "base64url").toString("utf8"));
      return { subject: "", email: String(v.email), tenantId: v.org ? `dev:${v.org}` : null, emailVerified: true, authTime: Number(v.at), secondFactor: true };
    } catch {
      return null;
    }
  }
  if (cookie.startsWith("own.")) return keptSession(cookie);
  try {
    const c = await authFor(claimedTenant(cookie)).verifySessionCookie(cookie, true);
    return { subject: c.uid, email: (c.email ?? "").toLowerCase(), tenantId: c.firebase.tenant ?? null, emailVerified: c.email_verified === true, authTime: c.auth_time, secondFactor: Boolean(c.firebase.sign_in_second_factor) };
  } catch {
    return null;
  }
}
export const devSession = (org: string | null, email: string) => `dev.${Buffer.from(JSON.stringify({ org, email: email.toLowerCase(), at: Math.floor(Date.now() / 1000) })).toString("base64url")}`;

/** Ties a proven Google address to the account of the person who was invited with it. `subject` is null for platform staff, who are found by email. */
export async function joinGoogle(tenantId: string | null, subject: string | null, who: GooglePerson): Promise<void> {
  const auth = authFor(tenantId), missing = (error: { code?: string }) => { if (error.code === "auth/user-not-found") return null; throw error; };
  const user = await (subject ? auth.getUser(subject) : auth.getUserByEmail(who.email)).catch(missing);
  if (!user) throw new HttpError(403, "Use the link in your invitation email first, then sign in.");
  const linked = user.providerData.find((x) => x.providerId === "google.com");
  if (linked?.uid === who.sub) return;
  // An empty account left by an earlier try holds the same Google identity. Nobody invited it, so it goes.
  const stray = await auth.getUserByProviderUid("google.com", who.sub).catch(missing);
  if (stray && stray.uid !== user.uid) await auth.deleteUser(stray.uid);
  if (linked) await auth.updateUser(user.uid, { providersToUnlink: ["google.com"] });
  await auth.updateUser(user.uid, { emailVerified: true, providerToLink: { providerId: "google.com", uid: who.sub, email: who.email } });
}

/** Creates the sign-in for an invited person and returns a single-use link for choosing a password. The first administrator can also be given a temporary one. */
export async function createAccount(tenantId: string | null, email: string, displayName: string, password?: string): Promise<{ subject: string | null; link: string }> {
  const base = process.env.PUBLIC_URL ?? "http://localhost:3000";
  if (devMode()) return { subject: null, link: `${base}/login` };
  const auth = authFor(tenantId);
  // Callers have checked that nobody here uses this email. An account that already has it was made by someone else, so it is never adopted.
  const stray = await auth.getUserByEmail(email).catch((error: { code?: string }) => { if (error.code === "auth/user-not-found") return null; throw error; });
  if (stray) await auth.deleteUser(stray.uid);
  const user = await auth.createUser({ email, displayName, /* The authenticator app cannot be set up on an unproven address, and there is no email step here to prove it. */ ...(password ? { password, emailVerified: true } : {}) });
  return { subject: user.uid, link: await auth.generatePasswordResetLink(email, { url: `${base}/login` }) };
}
export async function setPassword(tenantId: string | null, subject: string, password: string): Promise<void> {
  if (devMode()) return;
  const auth = authFor(tenantId);
  await auth.updateUser(subject, { password, emailVerified: true });
  await auth.revokeRefreshTokens(subject);
}
export const signedInBefore = async (tenantId: string | null, subject: string) => devMode() || Boolean((await authFor(tenantId).getUser(subject)).metadata.lastSignInTime);
/** When this account's password last changed, in milliseconds. The admin library does not pass this on, so it is asked for directly. */
export async function passwordChangedAt(tenantId: string | null, subject: string): Promise<number> {
  if (devMode()) return 0;
  const emulator = process.env.FIREBASE_AUTH_EMULATOR_HOST, host = emulator ? `http://${emulator}/identitytoolkit.googleapis.com` : "https://identitytoolkit.googleapis.com";
  const r = await fetch(`${host}/v1/projects/${process.env.GCP_PROJECT_ID}/${tenantId ? `tenants/${tenantId}/` : ""}accounts:lookup`, { method: "POST", signal: AbortSignal.timeout(10_000), headers: { authorization: `Bearer ${emulator ? "owner" : await serviceToken()}`, "content-type": "application/json" }, body: JSON.stringify({ localId: [subject] }) });
  if (!r.ok) throw new Error(`account lookup answered ${r.status}`);
  return Number(((await r.json()) as { users?: { passwordUpdatedAt?: number }[] }).users?.[0]?.passwordUpdatedAt ?? 0);
}
export async function setAccountDisabled(tenantId: string | null, subject: string, disabled: boolean): Promise<void> {
  if (devMode()) return;
  const auth = authFor(tenantId);
  await auth.updateUser(subject, { disabled });
  if (disabled) await auth.revokeRefreshTokens(subject);
}
export async function createTenant(name: string): Promise<string | null> {
  if (devMode()) return null;
  const displayName = name.replace(/[^A-Za-z0-9-]/g, "-").replace(/^[^A-Za-z]+/, "").slice(0, 20).padEnd(4, "x");
  const tenant = await identity().tenantManager().createTenant({
    displayName,
    emailSignInConfig: { enabled: true, passwordRequired: true },
    multiFactorConfig: { state: "ENABLED", providerConfigs: [{ state: "ENABLED", totpProviderConfig: { adjacentIntervals: 1 } }] },
  });
  await allowGoogle(tenant.tenantId);
  return tenant.tenantId;
}
