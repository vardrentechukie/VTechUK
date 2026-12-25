"use client";
import { useEffect, useState, type FormEvent } from "react";
import { post } from "@/lib/client";
export function Choose() {
  const [token, setToken] = useState<string | null>(null), [busy, setBusy] = useState(false), [shown, setShown] = useState(false), [wrong, setWrong] = useState<{ text: string; over?: boolean } | null>(null);
  // Taken out of the address at once, so it is not left in the history or read over a shoulder.
  useEffect(() => { const t = setTimeout(() => { setToken(location.hash.slice(1)); history.replaceState(null, "", location.pathname); }, 0); return () => clearTimeout(t); }, []);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const f = new FormData(e.currentTarget);
    if (f.get("password") !== f.get("again")) return setWrong({ text: "The two passwords are different" });
    setBusy(true); setWrong(null);
    const r = await post<{ platform: boolean }>("/api/session/password", { token, password: String(f.get("password")) });
    if (r.ok) location.href = `/login?changed=1${r.data.platform ? "&platform=1" : ""}`; else { setWrong({ text: r.error, over: r.code === "link-over" }); setBusy(false); }
  }
  if (token === "") return <div className="form"><h1>This link is not complete</h1><p>Open it again from the email. If it still does not work, choose “Forgotten it?” on the sign-in page.</p><a className="btn" href="/login">Go to sign in</a></div>;
  const type = shown ? "text" : "password";
  return <form className="form" onSubmit={save}><div><h1>Choose your password</h1><p className="muted">At least 12 characters. Three random words work well.</p></div>
    <div className="field"><label htmlFor="password">New password</label><span className="secret"><input id="password" name="password" type={type} className="input" autoComplete="new-password" autoCapitalize="none" spellCheck={false} minLength={12} maxLength={128} required /><button type="button" onClick={() => setShown(!shown)} aria-label={shown ? "Hide password" : "Show password"}>{shown ? "Hide" : "Show"}</button></span></div>
    <div className="field"><label htmlFor="again">New password again</label><input id="again" name="again" type={type} className="input" autoComplete="new-password" autoCapitalize="none" spellCheck={false} required /></div>
    {wrong && <p role="alert" className="note bad">{wrong.text}</p>}{wrong?.over ? <a className="btn" href="/login">Go to sign in</a> : <button className="btn" disabled={busy || !token}>{busy ? "Saving…" : "Save my password"}</button>}</form>;
}
