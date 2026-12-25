import "server-only";
import { renderLetter, type Letter } from "@/domain/letter";
import { setting } from "./google";

/** Email through Resend. The key lives in Secret Manager (infra/email.sh puts it there) and only the web service can read it. */
export async function sendMail(to: string, subject: string, text: string, html?: string): Promise<void> {
  const from = setting("MAIL_FROM"), key = setting("RESEND_API_KEY");
  if (!from || !key || key === "not-set") throw new Error("email is not configured");
  if (!/^[^\s@<>,;"]+@[^\s@<>,;"]+$/.test(to)) throw new Error("that is not one email address");
  const r = await fetch("https://api.resend.com/emails", { method: "POST", signal: AbortSignal.timeout(15_000), headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ from: `Vardren <${from}>`, to: [to], subject: subject.replace(/[\r\n]+/g, " ").trim(), text, html, headers: { "Auto-Submitted": "auto-generated" } }) });
  if (!r.ok) throw new Error(`Resend answered ${r.status}`);
}

/** Lays a letter out and sends it. Anything queued before letters had a design still has a subject, some text and a link, which is enough. */
export async function sendLetter(to: string, letter: Letter, organisation?: string | null): Promise<void> {
  const m = renderLetter(letter, { home: process.env.PUBLIC_URL ?? "", organisation });
  await sendMail(to, m.subject, m.text, m.html);
}
