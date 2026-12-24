import "server-only";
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

/**
 * Switches on "Sign in with Google" for one organisation. The browser hands Google's signed answer straight to Identity Platform, which checks it
 * against this client ID. That way of signing in never uses the client's password, so Vardren does not ask for or hold it.
 */
export async function allowGoogle(tenantId: string): Promise<void> {
  const clientId = setting("GOOGLE_CLIENT_ID");
  if (!clientId || process.env.FIREBASE_AUTH_EMULATOR_HOST) return;
  const r = await fetch(`https://identitytoolkit.googleapis.com/admin/v2/projects/${process.env.GCP_PROJECT_ID}/tenants/${tenantId}/defaultSupportedIdpConfigs?idpId=google.com`, { method: "POST", signal: AbortSignal.timeout(15_000),
    headers: { authorization: `Bearer ${await serviceToken()}`, "content-type": "application/json" }, body: JSON.stringify({ enabled: true, clientId, clientSecret: "not-used" }) });
  // 409: it is already on.
  if (!r.ok && r.status !== 409) throw new Error(`Google sign-in could not be switched on: ${r.status}`);
}
