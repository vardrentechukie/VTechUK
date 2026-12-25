"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { post } from "@/lib/client";
/** Clients have no password. Each sign-in is a code sent to the address their login was agreed for. */
export function ClientGate({ org }: { org: string }) {
  const router = useRouter(), [who, setWho] = useState<{ org: string; email: string } | null>(null), [busy, setBusy] = useState(false), [bad, setBad] = useState(""), [again, setAgain] = useState(false);
  async function run(url: string, body: object, done: () => void) { setBusy(true); setBad(""); const r = await post(url, body); setBusy(false); if (r.ok) done(); else setBad(r.error); }
  if (who) return <form className="form" onSubmit={(e) => { e.preventDefault(); void run("/api/client/open", { ...who, code: String(new FormData(e.currentTarget).get("code")) }, () => router.refresh()); }}><div><h1>Check your email</h1><p className="muted">If {who.email} has a login, a six-digit code is on its way. It works for 10 minutes.</p></div>
    <div className="field"><label htmlFor="code">Code</label><input id="code" name="code" className="input mono" inputMode="numeric" autoComplete="one-time-code" pattern="\s*\d{6}\s*" required autoFocus /></div>{bad && <p className="wrong" role="alert">{bad}</p>}<button className="btn" disabled={busy}>Sign in</button>
    <div className="row"><button type="button" className="btn quiet small" disabled={busy || again} onClick={() => void run("/api/client/code", who, () => setAgain(true))}>{again ? "Another is on its way" : "Send another code"}</button><button type="button" className="btn quiet small" onClick={() => { setWho(null); setBad(""); setAgain(false); }}>Change the email</button></div></form>;
  return <form className="form" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget), w = { org: String(f.get("org")), email: String(f.get("email")) }; void run("/api/client/code", w, () => setWho(w)); }}><div><h1>Client sign-in</h1><p className="muted">For the customers of security companies. There is no password: we email you a code.</p></div>
    <div className="field"><label htmlFor="org">Company code</label><input id="org" name="org" className="input" required defaultValue={org} autoCapitalize="none" autoCorrect="off" spellCheck={false} /><span className="hint">Your security company can tell you this.</span></div><div className="field"><label htmlFor="email">Your email</label><input id="email" name="email" type="email" className="input" required autoComplete="email" /></div>
    {bad && <p className="wrong" role="alert">{bad}</p>}<button className="btn" disabled={busy}>{busy ? "Sending…" : "Send me a code"}</button></form>;
}
export function ClientOut() { const router = useRouter(); return <button type="button" className="btn quiet small" onClick={() => void post("/api/client/close", {}).then(() => router.refresh())}>Sign out</button>; }
