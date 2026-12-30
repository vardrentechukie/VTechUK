"use client";
import { useEffect, useState, type FormEvent } from "react";
import { PasskeySignIn } from "@/components/passkeys";
import { post, type Reply } from "@/lib/client";
import { RecoveryCodes, SetUp } from "@/components/authenticator";
import { GoogleButton } from "./google-button";

type Answer = { home: string; recovery?: string[] } | { step: "code"; token: string } | { step: "enrol"; token: string; secret: string; address: string };
type Step = { is: "details" } | { is: "forgot" } | { is: "code"; token: string } | { is: "enrol"; token: string; secret: string; address: string } | { is: "saved"; codes: string[]; home: string };
export function SignIn({ googleClientId, dev, platform, changed, next, fixedOrg = null }: { googleClientId: string; dev: boolean; platform: boolean; changed: boolean; next: string; /** Set on a company address: the organisation is that company and cannot be changed. */ fixedOrg?: string | null }) {
  const [step, setStep] = useState<Step>({ is: "details" });
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; good?: boolean } | null>(changed ? { text: "Your new password is saved. Sign in with it now.", good: true } : null);
  const [org, setOrg] = useState(fixedOrg ?? "");
  /** Known from last time, so it is shown, not asked for. */
  const [known, setKnown] = useState(!!fixedOrg);
  const [shown, setShown] = useState(false);
  const [spare, setSpare] = useState(false);
  useEffect(() => { if (fixedOrg) return; const t = setTimeout(() => { const typed = (document.getElementById("org") as HTMLInputElement | null)?.value, last = localStorage.getItem("vardren.org") ?? ""; if (typed) setOrg(typed); else if (last) { setOrg(last); setKnown(true); } }, 0); return () => clearTimeout(t); }, [fixedOrg]);
  const where = platform ? null : org.trim().toLowerCase();

  const leave = (home: string) => { location.href = next && next.startsWith("/") && !next.startsWith("//") && !next.includes("\\") ? next : home; };
  function take(r: Reply<Answer>) {
    if (!r.ok) { if (r.code === "start-again") setStep({ is: "details" }); setSaid({ text: r.error }); return; }
    if ("step" in r.data) { setSpare(false); setStep(r.data.step === "code" ? { is: "code", token: r.data.token } : { is: "enrol", ...r.data }); return; }
    if (where) localStorage.setItem("vardren.org", where);
    if (r.data.recovery) setStep({ is: "saved", codes: r.data.recovery, home: r.data.home }); else leave(r.data.home);
  }
  async function attempt(work: () => Promise<void>) { setBusy(true); setSaid(null); try { await work(); } finally { setBusy(false); } }
  const run = (work: (f: FormData) => Promise<void>) => (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const f = new FormData(e.currentTarget); void attempt(() => work(f)); };
  const details = run(async (f) => { const email = String(f.get("email")).trim(); take(await post<Answer>("/api/session", dev ? { dev: { org: where, email } } : { org: where, email, password: String(f.get("password")) })); });
  /** Only Vardren staff, on the platform console, sign in with Google. Companies use their organisation code, email and password. */
  const google = (credential: string) => attempt(async () => take(await post<Answer>("/api/session/google", { org: null, credential })));
  const code = run(async (f) => { if (step.is === "code" || step.is === "enrol") take(await post<Answer>("/api/session/code", { token: step.token, code: String(f.get("code")) })); });
  const forgot = run(async (f) => { const r = await post("/api/session/reset", { org: where, email: String(f.get("email")).trim() }); setSaid(r.ok ? { text: "If that account exists, a link to choose a new password is on its way. It works for one hour.", good: true } : { text: r.error }); if (r.ok) setStep({ is: "details" }); });

  const message = said && <p role={said.good ? "status" : "alert"} className={`note ${said.good ? "good" : "bad"}`}>{said.text}</p>;
  const back = (label: string) => <button type="button" className="link" onClick={() => { setSaid(null); setStep({ is: "details" }); }}>{label}</button>;
  const organisation = <>{!platform && known && <p className="known"><span>Organisation <strong>{org}</strong></span>{!fixedOrg && <button type="button" className="link" onClick={() => { setKnown(false); setOrg(""); setTimeout(() => document.getElementById("org")?.focus(), 0); }}>Change</button>}</p>}
    {!platform && !known && <div className="field"><label htmlFor="org">Organisation code</label><input id="org" name="org" className="input" required value={org} onChange={(e) => setOrg(e.target.value)} autoCapitalize="none" autoComplete="organization" spellCheck={false} aria-describedby="org-h" /><span id="org-h" className="hint">It is in your invitation email.</span></div>}</>;
  if (step.is === "saved") return <div className="form"><h1>Keep these recovery codes</h1><RecoveryCodes codes={step.codes} /><button type="button" className="btn" onClick={() => leave(step.home)}>I have saved them</button></div>;
  if (step.is === "enrol") return <form className="form" onSubmit={code}><h1>Set up your authenticator app</h1><p>Your role needs a second step to sign in.</p><SetUp secret={step.secret} address={step.address} />{message}<button className="btn" disabled={busy}>{busy ? "Checking…" : "Continue"}</button>{back("Start again")}</form>;
  if (step.is === "code") return <form className="form" onSubmit={code}><h1>{spare ? "Use a recovery code" : "Enter your code"}</h1><p>{spare ? "Each one works once." : "Open your authenticator app and enter the code for Vardren."}</p>
    {spare ? <div className="field"><label htmlFor="code">Recovery code</label><input key="spare" id="code" name="code" className="input mono" autoCapitalize="characters" autoComplete="off" spellCheck={false} required autoFocus placeholder="XXXX-XXXX-XXXX" /></div>
      : <div className="field"><label htmlFor="code">Six-digit code</label><input key="app" id="code" name="code" className="input mono" inputMode="numeric" autoComplete="one-time-code" required pattern="[0-9 ]{6,7}" autoFocus /></div>}
    {message}<button className="btn" disabled={busy}>{busy ? "Checking…" : "Continue"}</button><div className="row between"><button type="button" className="link" onClick={() => { setSpare(!spare); setSaid(null); }}>{spare ? "Use my app" : "I do not have my phone"}</button>{back("Start again")}</div></form>;
  if (step.is === "forgot") return <form className="form" onSubmit={forgot}><div><h1>Choose a new password</h1><p className="muted">We will email you a link.</p></div>{organisation}<div className="field"><label htmlFor="email">Work email</label><input id="email" name="email" type="email" className="input" autoComplete="username" required /></div>{message}<button className="btn" disabled={busy}>{busy ? "Sending…" : "Email me a link"}</button>{back("Back to sign in")}</form>;
  return <form className="form" onSubmit={details}><div><h1>{platform ? "Platform console" : "Sign in to Vardren"}</h1><p className="muted">{platform ? "For Vardren staff." : "Use the account your company set up for you."}</p></div>{dev && <p className="note">Development sign-in: no password is checked.</p>}
    {organisation}
    {platform && !dev && googleClientId && <GoogleButton clientId={googleClientId} onCredential={google} />}
    <div className="field"><label htmlFor="email">Work email</label><input id="email" name="email" type="email" className="input" autoComplete="username" required /></div>
    {!dev && <div className="field"><span className="over"><label htmlFor="password">Password</label><button type="button" className="link" onClick={() => { setSaid(null); setStep({ is: "forgot" }); }}>Forgotten it?</button></span><span className="secret"><input id="password" name="password" type={shown ? "text" : "password"} className="input" autoComplete="current-password" autoCapitalize="none" spellCheck={false} required /><button type="button" onClick={() => setShown(!shown)} aria-label={shown ? "Hide password" : "Show password"}>{shown ? "Hide" : "Show"}</button></span></div>}
    {message}<button className="btn" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
    {!platform && (fixedOrg || where) && <><p className="or"><span>or</span></p><PasskeySignIn org={() => (fixedOrg ? null : where)} next={next} onError={(text) => setSaid(text ? { text } : null)} /></>}</form>;
}
