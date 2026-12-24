import "server-only";
import { setting } from "./google";

/** Email through Resend. The key lives in Secret Manager (infra/email.sh puts it there) and only the web service can read it. */
export async function sendMail(to: string, subject: string, text: string): Promise<void> {
  const from = setting("MAIL_FROM"), key = setting("RESEND_API_KEY");
  if (!from || !key || key === "not-set") throw new Error("email is not configured");
  if (!/^[^\s@<>,;"]+@[^\s@<>,;"]+$/.test(to)) throw new Error("that is not one email address");
  const r = await fetch("https://api.resend.com/emails", { method: "POST", signal: AbortSignal.timeout(15_000), headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ from: `Vardren <${from}>`, to: [to], subject: subject.replace(/[\r\n]+/g, " ").trim(), text, headers: { "Auto-Submitted": "auto-generated" } }) });
  if (!r.ok) throw new Error(`Resend answered ${r.status}`);
}
