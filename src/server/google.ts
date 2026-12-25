import "server-only";
import { OAuth2Client } from "google-auth-library";
import { HttpError } from "./errors";
export const setting = (name: string) => { const v = process.env[name]?.trim(); return v && v !== "none" ? v : null; };

export type GooglePerson = { sub: string; email: string };
/**
 * Who a Google credential belongs to. Google signs it for this app alone. It can only speak for an address it runs: Gmail, or a company's own
 * Google Workspace. Anyone can open a Google account under someone else's work address elsewhere, so those people use their password.
 */
export async function googlePerson(credential: string): Promise<GooglePerson> {
  const claims = await (async () => {
    // Browser tests stand in for Google with unsigned answers. Cloud Run always sets K_SERVICE, so this can never happen there.
    if (process.env.GOOGLE_STAND_IN === "1" && !process.env.K_SERVICE) return JSON.parse(credential) as { sub: string; email?: string; email_verified?: boolean; hd?: string };
    return (await new OAuth2Client().verifyIdToken({ idToken: credential, audience: setting("GOOGLE_CLIENT_ID")! })).getPayload();
  })().catch(() => null);
  if (!claims?.sub || !claims.email) throw new HttpError(401, "Google did not confirm who you are. Try again.");
  const email = claims.email.toLowerCase();
  if (!claims.email_verified || !(claims.hd || /@(gmail|googlemail)\.com$/.test(email))) throw new HttpError(403, "Google does not run that email address, so it cannot vouch for you. Sign in with your password.");
  return { sub: claims.sub, email };
}
