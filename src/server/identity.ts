import "server-only";
import { getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { HttpError } from "./errors";
import { allowGoogle, type GooglePerson } from "./google";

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

export async function openSession(idToken: string): Promise<string> {
  const auth = authFor(claimedTenant(idToken));
  const claims = await auth.verifyIdToken(idToken, true);
  if (Date.now() / 1000 - claims.auth_time > 300) throw new HttpError(401, "Sign in again");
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

/** Creates the sign-in for an invited person and returns a single-use link for choosing a password. Nobody ever sees a password. */
export async function createAccount(tenantId: string | null, email: string, displayName: string): Promise<{ subject: string | null; link: string }> {
  const base = process.env.PUBLIC_URL ?? "http://localhost:3000";
  if (devMode()) return { subject: null, link: `${base}/login` };
  const auth = authFor(tenantId);
  // Callers have checked that nobody here uses this email. An account that already has it was made by someone else, so it is never adopted.
  const stray = await auth.getUserByEmail(email).catch((error: { code?: string }) => { if (error.code === "auth/user-not-found") return null; throw error; });
  if (stray) await auth.deleteUser(stray.uid);
  const user = await auth.createUser({ email, displayName });
  return { subject: user.uid, link: await auth.generatePasswordResetLink(email, { url: `${base}/login` }) };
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
