import "server-only";
import { OAuth2Client } from "google-auth-library";
import { HttpError } from "./errors";
/** A short-lived token for this service's own identity, from Google's metadata server. No key is stored anywhere. */
let own: { token: string; until: number } | null = null;
export async function serviceToken(): Promise<string> {
  if (own && own.until > Date.now()) return own.token;
  const r = await fetch("http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token", { headers: { "metadata-flavor": "Google" }, signal: AbortSignal.timeout(5_000) });
  if (!r.ok) throw new Error(`metadata server answered ${r.status}`);
  const t = (await r.json()) as { access_token: string; expires_in: number };
  own = { token: t.access_token, until: Date.now() + (t.expires_in - 120) * 1000 };
  return own.token;
}
export const setting = (name: string) => { const v = process.env[name]?.trim(); return v && v !== "none" ? v : null; };

export type GooglePerson = { sub: string; email: string };
/**
 * Who a Google credential belongs to. Google signs it for this app alone. It can only speak for an address it runs: Gmail, or a company's own
 * Google Workspace. Anyone can open a Google account under someone else's work address elsewhere, so those people use their password.
 */
export async function googlePerson(credential: string): Promise<GooglePerson> {
  const claims = await (async () => {
    // The emulator's stand-in is not signed. identity() refuses to run on Cloud Run with the emulator set.
    if (process.env.FIREBASE_AUTH_EMULATOR_HOST && !process.env.K_SERVICE) return JSON.parse(credential) as { sub: string; email?: string; email_verified?: boolean; hd?: string };
    return (await new OAuth2Client().verifyIdToken({ idToken: credential, audience: setting("GOOGLE_CLIENT_ID")! })).getPayload();
  })().catch(() => null);
  if (!claims?.sub || !claims.email) throw new HttpError(401, "Google did not confirm who you are. Try again.");
  const email = claims.email.toLowerCase();
  if (!claims.email_verified || !(claims.hd || /@(gmail|googlemail)\.com$/.test(email))) throw new HttpError(403, "Google does not run that email address, so it cannot vouch for you. Sign in with your password.");
  return { sub: claims.sub, email };
}

/**
 * Switches on "Sign in with Google" for one organisation. The browser hands Google's signed answer straight to Identity Platform, which checks it
 * against this client ID. That way of signing in never uses the client's password, so Vardren does not ask for or hold it.
 */
export async function allowGoogle(tenantId: string): Promise<void> {
  const clientId = setting("GOOGLE_CLIENT_ID");
  if (!clientId || process.env.FIREBASE_AUTH_EMULATOR_HOST) return;
  const r = await fetch(`https://identitytoolkit.googleapis.com/v2/projects/${process.env.GCP_PROJECT_ID}/tenants/${tenantId}/defaultSupportedIdpConfigs?idpId=google.com`, { method: "POST", signal: AbortSignal.timeout(15_000),
    headers: { authorization: `Bearer ${await serviceToken()}`, "content-type": "application/json" }, body: JSON.stringify({ enabled: true, clientId, clientSecret: "not-used" }) });
  // 409: it is already on.
  if (!r.ok && r.status !== 409) throw new Error(`Google sign-in could not be switched on: ${r.status}`);
}
