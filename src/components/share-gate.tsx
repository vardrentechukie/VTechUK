"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { post } from "@/lib/client";
/** The recipient proves they hold the mailbox the share was approved for. */
export function ShareGate({ token, email }: { token: string; email: string }) {
  const router = useRouter(), [sent, setSent] = useState(false), [busy, setBusy] = useState(false), [bad, setBad] = useState(""), [note, setNote] = useState("");
  async function run(work: () => ReturnType<typeof post>, done: () => void) { setBusy(true); setBad(""); const r = await work(); setBusy(false); if (r.ok) done(); else setBad(r.error); }
  return <div className="in stack"><p>To open it, confirm it is you. We send a six-digit code to <strong>{email}</strong>. It can take a few minutes to arrive, and it may be in your junk folder.</p>
    {sent ? <form className="form" onSubmit={(e) => { e.preventDefault(); const code = String(new FormData(e.currentTarget).get("code")); void run(() => post(`/api/share/${token}/open`, { code }), () => router.refresh()); }}>
      <div className="field"><label htmlFor="code">Code from the email</label><input id="code" name="code" className="input mono" inputMode="numeric" autoComplete="one-time-code" pattern="\s*\d{6}\s*" required autoFocus /></div>
      <div className="row"><button className="btn" disabled={busy}>Open</button><button type="button" className="btn quiet" disabled={busy} onClick={() => run(() => post(`/api/share/${token}/code`, {}), () => setNote("Another code is on its way."))}>Send another code</button></div></form>
      : <button type="button" className="btn" disabled={busy} onClick={() => run(() => post(`/api/share/${token}/code`, {}), () => setSent(true))}>{busy ? "Sending…" : "Send me a code"}</button>}
    {note && !bad && <p className="muted small" role="status">{note}</p>}
    {bad && <p className="wrong" role="alert">{bad}</p>}</div>;
}
