import "server-only";
import { serviceToken, setting } from "./google";

/**
 * Email through Gmail, as one mailbox in the company's Google Workspace. A separate identity (MAIL_IDENTITY) does nothing but send: a Workspace
 * administrator allows it the "send" permission alone, so it cannot read mail, and Google signs for it, so there is no key or password to keep.
 */
const scope = "https://www.googleapis.com/auth/gmail.send";
let ready: { token: string; until: number } | null = null;
export const forgetMailToken = () => { ready = null; };
async function mailToken(from: string, identity: string): Promise<string> {
  if (ready && ready.until > Date.now()) return ready.token;
  const now = Math.floor(Date.now() / 1000), claims = { iss: identity, sub: from, scope, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 };
  const signed = await fetch(`https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${identity}:signJwt`, { method: "POST", signal: AbortSignal.timeout(10_000), headers: { authorization: `Bearer ${await serviceToken()}`, "content-type": "application/json" }, body: JSON.stringify({ payload: JSON.stringify(claims) }) });
  if (!signed.ok) throw new Error(`Google would not sign for the mail identity (${signed.status})`);
  const swap = await fetch("https://oauth2.googleapis.com/token", { method: "POST", signal: AbortSignal.timeout(10_000), body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: ((await signed.json()) as { signedJwt: string }).signedJwt }) });
  if (!swap.ok) throw new Error(swap.status === 401 || swap.status === 400 ? "Gmail has not been approved in the Google Workspace admin console, or the sending mailbox does not exist" : `Google sign-in for mail answered ${swap.status}`);
  const t = (await swap.json()) as { access_token: string; expires_in: number };
  ready = { token: t.access_token, until: Date.now() + (t.expires_in - 120) * 1000 };
  return ready.token;
}
/** Header text on one line, encoded if it needs to be. A line break here would let someone add headers of their own. */
export const header = (text: string) => { const line = text.replace(/[\r\n]+/g, " ").trim(); return /^[\x20-\x7e]*$/.test(line) ? line : (line.match(/.{1,12}/gsu) ?? []).map((part) => `=?UTF-8?B?${Buffer.from(part).toString("base64")}?=`).join("\r\n "); };
export function message(from: string, to: string, subject: string, text: string): string {
  if (!/^[^\s@<>,;"]+@[^\s@<>,;"]+$/.test(to)) throw new Error("that is not one email address");
  const body = Buffer.from(text.replace(/\r?\n/g, "\r\n")).toString("base64").replace(/.{76}/g, "$&\r\n");
  return [`From: Vardren <${from}>`, `To: ${to}`, `Subject: ${header(subject)}`, "MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "Auto-Submitted: auto-generated", "", body].join("\r\n");
}
export async function sendMail(to: string, subject: string, text: string): Promise<void> {
  const from = setting("MAIL_FROM"), identity = setting("MAIL_IDENTITY");
  if (!from || !identity) throw new Error("email is not configured");
  const raw = Buffer.from(message(from, to, subject, text)).toString("base64url");
  const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", signal: AbortSignal.timeout(15_000), headers: { authorization: `Bearer ${await mailToken(from, identity)}`, "content-type": "application/json" }, body: JSON.stringify({ raw }) });
  if (r.status === 401) ready = null;
  if (!r.ok) throw new Error(`Gmail answered ${r.status}`);
}
