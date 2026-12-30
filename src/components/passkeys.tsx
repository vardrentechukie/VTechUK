"use client";
import { startAuthentication, startRegistration, browserSupportsWebAuthn } from "@simplewebauthn/browser";
import { Fingerprint, KeyRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { post } from "@/lib/client";
import { Panel } from "./ui";

/** A sensible name for the passkey from the device it is made on. People can change it. */
const deviceName = () => { const u = navigator.userAgent; return /iPhone/.test(u) ? "iPhone" : /iPad/.test(u) ? "iPad" : /Android/.test(u) ? "Android phone" : /Mac/.test(u) ? "Mac" : /Windows/.test(u) ? "Windows computer" : "This device"; };
const cancelled = (e: unknown) => e instanceof Error && (e.name === "NotAllowedError" || e.name === "AbortError");

/** Your passkeys: Face ID, a fingerprint or a screen lock instead of a password and code, on this company's address. */
export function Passkeys({ keys }: { keys: { id: string; name: string; when: string }[] }) {
  const router = useRouter();
  const [can, setCan] = useState<boolean | null>(null), [busy, setBusy] = useState(false), [wrong, setWrong] = useState<{ text: string; reauth: boolean } | null>(null), [done, setDone] = useState(""), [sure, setSure] = useState("");
  useEffect(() => { const t = setTimeout(() => setCan(browserSupportsWebAuthn()), 0); return () => clearTimeout(t); }, []);
  async function add() {
    setBusy(true); setWrong(null); setDone("");
    const o = await post<Parameters<typeof startRegistration>[0]["optionsJSON"]>("/api/act/me.passkey.options", {});
    if (!o.ok) { setBusy(false); return setWrong({ text: o.error, reauth: o.code === "reauth" || o.status === 401 }); }
    try {
      const response = await startRegistration({ optionsJSON: o.data });
      const r = await post("/api/act/me.passkey.add", { name: deviceName(), response });
      if (!r.ok) setWrong({ text: r.error, reauth: r.code === "reauth" || r.status === 401 }); else { setDone("Passkey added. Next time, choose “Sign in with a passkey”."); router.refresh(); }
    } catch (e) { setWrong({ text: cancelled(e) ? "Nothing was added." : e instanceof Error && e.name === "InvalidStateError" ? "This device already has a passkey for your account." : "This device could not make a passkey.", reauth: false }); }
    setBusy(false);
  }
  async function remove(id: string) { setBusy(true); setWrong(null); const r = await post("/api/act/me.passkey.remove", { id }); setBusy(false); setSure(""); if (!r.ok) setWrong({ text: r.error, reauth: r.code === "reauth" || r.status === 401 }); else router.refresh(); }
  return <Panel title="Face ID and fingerprint"><div className="stack">
    <p>{keys.length ? "Sign in with a passkey instead of your password and code." : "Sign in with Face ID, a fingerprint or your screen lock instead of typing a password and code. It is quicker, and nobody can trick you into giving it away."}</p>
    {keys.length > 0 && <ul className="list keys">{keys.map((k) => <li key={k.id}><span><KeyRound aria-hidden /><span><strong>{k.name}</strong><span className="small muted" style={{ display: "block" }}>{k.when}</span></span></span><button type="button" className="btn quiet small" disabled={busy} onClick={() => (sure === k.id ? remove(k.id) : setSure(k.id))}>{sure === k.id ? "Yes, remove it" : "Remove"}</button></li>)}</ul>}
    {wrong && <p role="alert" className="wrong">{wrong.text} {wrong.reauth && <a href={`/login?next=${encodeURIComponent(location.pathname)}`}>Sign in again</a>}</p>}
    {done && <p role="status" className="note good">{done}</p>}
    {can === false ? <p className="small muted">This browser cannot use passkeys.</p> : <div><button type="button" className="btn" disabled={busy || !can} onClick={add}><Fingerprint aria-hidden />{busy ? "Waiting for your device…" : keys.length ? "Add another device" : "Set up on this device"}</button></div>}
    <p className="small muted">A passkey works on this company’s Vardren address. Your password still works too.</p>
  </div></Panel>;
}

/** The sign-in page's passkey button. The company comes from the address, or from the code typed in. */
export function PasskeySignIn({ org, next, onError }: { org: () => string | null; next: string | null; onError: (text: string) => void }) {
  const [can, setCan] = useState(false), [busy, setBusy] = useState(false);
  useEffect(() => { const t = setTimeout(() => setCan(browserSupportsWebAuthn()), 0); return () => clearTimeout(t); }, []);
  if (!can) return null;
  async function go() {
    setBusy(true); onError("");
    const o = await post<Parameters<typeof startAuthentication>[0]["optionsJSON"]>("/api/session/passkey", { stage: "options", org: org() });
    if (!o.ok) { setBusy(false); return onError(o.error); }
    try {
      const response = await startAuthentication({ optionsJSON: o.data });
      const r = await post<{ home: string }>("/api/session/passkey", { stage: "verify", org: org(), response });
      if (!r.ok) { setBusy(false); return onError(r.error); }
      location.assign(next && next.startsWith("/") && !next.startsWith("//") ? next : r.data.home);
    } catch (e) { setBusy(false); onError(cancelled(e) ? "" : "Your device could not sign you in with a passkey. Use your password."); }
  }
  return <button type="button" className="btn soft wide-btn passkey-btn" disabled={busy} onClick={go}><Fingerprint aria-hidden />{busy ? "Waiting for your device…" : "Sign in with a passkey"}</button>;
}
