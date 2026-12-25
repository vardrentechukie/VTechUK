"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Auth, MultiFactorResolver, TotpSecret, User } from "firebase/auth";
import { post } from "@/lib/client";
import { GoogleButton } from "./google-button";

export type PublicConfig = { apiKey: string; authDomain: string; projectId: string; emulator: string; googleClientId: string };
type Step = { is: "details" } | { is: "code"; resolver: MultiFactorResolver } | { is: "enrol"; user: User; secret: TotpSecret; qr: string };
const plain: Record<string, string> = {
  "auth/admin-restricted-operation": "No Vardren account uses that Google address. Ask your administrator to invite it.", "auth/operation-not-allowed": "Google sign-in is not switched on here yet. Use your password.", "auth/account-exists-with-different-credential": "Sign in with your password for this account.",
  "auth/too-many-requests": "Too many attempts. Wait a few minutes and try again.", "auth/network-request-failed": "No connection. Check your signal and try again.", "auth/user-disabled": "This account has been switched off. Ask your administrator.",
  "auth/invalid-verification-code": "That code is not right. Use the newest code in your app.", "auth/code-expired": "That code has run out. Use the newest code in your app.", "auth/unverified-email": "Use the link in your invitation email first, then sign in.",
};
export function SignIn({ config, dev, platform, changed, next }: { config: PublicConfig; dev: boolean; platform: boolean; changed: boolean; next: string }) {
  const auth = useRef<Auth | null>(null);
  const [step, setStep] = useState<Step>({ is: "details" });
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; good?: boolean } | null>(changed ? { text: "Your new password is saved. Sign in with it now.", good: true } : null);
  const [org, setOrg] = useState("");
  /** Known from last time, so it is shown, not asked for. */
  const [known, setKnown] = useState(false);
  const [shown, setShown] = useState(false);
  useEffect(() => { const t = setTimeout(() => { const typed = (document.getElementById("org") as HTMLInputElement | null)?.value, last = localStorage.getItem("vardren.org") ?? ""; if (typed) setOrg(typed); else if (last) { setOrg(last); setKnown(true); } }, 0); return () => clearTimeout(t); }, []);

  async function firebase() {
    const [{ initializeApp, getApps }, sdk] = await Promise.all([import("firebase/app"), import("firebase/auth")]);
    if (!auth.current) {
      auth.current = sdk.initializeAuth(getApps()[0] ?? initializeApp(config), { persistence: sdk.inMemoryPersistence });
      if (config.emulator) sdk.connectAuthEmulator(auth.current, `http://${config.emulator}`, { disableWarnings: true });
    }
    return { sdk, auth: auth.current };
  }
  async function pointAtTenant(a: Auth) {
    if (platform) { a.tenantId = null; return; }
    const r = await fetch(`/api/session?org=${encodeURIComponent(org.trim())}`);
    if (!r.ok) throw new Error((await r.json().catch(() => null))?.error);
    a.tenantId = (await r.json()).tenant;
  }
  async function open(body: object, user?: User) {
    const r = await post<{ home: string }>("/api/session", body);
    if (r.ok) {
      if (!platform) localStorage.setItem("vardren.org", org.trim().toLowerCase());
      if (auth.current) await auth.current.signOut();
      location.href = next && next.startsWith("/") && !next.startsWith("//") && !next.includes("\\") ? next : r.data.home;
      return;
    }
    if (r.code === "mfa-required" && user) {
      const { sdk } = await firebase();
      const secret = await sdk.TotpMultiFactorGenerator.generateSecret(await sdk.multiFactor(user).getSession());
      const { toDataURL } = await import("qrcode");
      setStep({ is: "enrol", user, secret, qr: await toDataURL(secret.generateQrCodeUrl(user.email ?? "Vardren", "Vardren"), { margin: 1, width: 200 }) });
      return;
    }
    setSaid({ text: r.error });
  }
  async function attempt(work: () => Promise<void>) {
    setBusy(true); setSaid(null);
    try { await work(); } catch (error) {
      const code = (error as { code?: string }).code ?? "";
      if (code === "auth/multi-factor-auth-required") { const { sdk, auth: a } = await firebase(); setStep({ is: "code", resolver: sdk.getMultiFactorResolver(a, error as Parameters<typeof sdk.getMultiFactorResolver>[1]) }); }
      else setSaid({ text: plain[code] ?? (code ? "Those details do not match an account. Check them and try again." : (error as Error).message || "Sign-in did not work. Try again.") });
    }
    setBusy(false);
  }
  const run = (work: (f: FormData) => Promise<void>) => (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const f = new FormData(e.currentTarget); void attempt(() => work(f)); };
  /** Google proves who they are. Vardren still decides whether they work here, and still asks for the authenticator code where the role needs it. */
  const google = (credential: string) => attempt(async () => {
    if (!platform && !org.trim()) { document.getElementById("org")?.focus(); throw new Error("Enter your organisation code first, then choose Google again."); }
    const joined = await post<{ tenant: string | null }>("/api/session/google", { org: platform ? null : org.trim(), credential });
    if (!joined.ok) throw new Error(joined.error);
    const { sdk, auth: a } = await firebase();
    a.tenantId = joined.data.tenant;
    const { user } = await sdk.signInWithCredential(a, sdk.GoogleAuthProvider.credential(credential));
    await open({ idToken: await user.getIdToken() }, user);
  });
  const details = run(async (f) => {
    const email = String(f.get("email")).trim();
    if (dev) return open({ dev: { org: platform ? null : org.trim().toLowerCase(), email } });
    const { sdk, auth: a } = await firebase();
    await pointAtTenant(a);
    const { user } = await sdk.signInWithEmailAndPassword(a, email, String(f.get("password")));
    await open({ idToken: await user.getIdToken() }, user);
  });
  const code = run(async (f) => {
    const { sdk } = await firebase();
    const value = String(f.get("code")).replace(/\s/g, "");
    if (step.is === "code") {
      const totp = step.resolver.hints.find((h) => h.factorId === sdk.TotpMultiFactorGenerator.FACTOR_ID);
      if (!totp) throw new Error("This account has no authenticator app set up. Ask your administrator.");
      const { user } = await step.resolver.resolveSignIn(sdk.TotpMultiFactorGenerator.assertionForSignIn(totp.uid, value));
      await open({ idToken: await user.getIdToken() }, user);
    } else if (step.is === "enrol") {
      await sdk.multiFactor(step.user).enroll(sdk.TotpMultiFactorGenerator.assertionForEnrollment(step.secret, value), "Authenticator app");
      setStep({ is: "details" });
      setSaid({ text: "Your authenticator app is set up. Sign in once more to finish.", good: true });
    }
  });
  async function forgot() {
    const email = (document.getElementById("email") as HTMLInputElement).value.trim();
    if (!email) return setSaid({ text: "Enter your work email first." });
    try { const { sdk, auth: a } = await firebase(); await pointAtTenant(a); await sdk.sendPasswordResetEmail(a, email); } catch { /* the answer is the same either way */ }
    setSaid({ text: "If that account exists, a link to choose a new password is on its way.", good: true });
  }
  const message = said && <p role={said.good ? "status" : "alert"} className={`note ${said.good ? "good" : "bad"}`}>{said.text}</p>;
  if (step.is !== "details") return <form className="form" onSubmit={code}><h1>{step.is === "enrol" ? "Set up your authenticator app" : "Enter your code"}</h1>
    {step.is === "enrol" ? <><p>Your role needs a second step to sign in. Scan this with an authenticator app, then enter the six-digit code it shows.</p>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={step.qr} alt="QR code for your authenticator app" width={200} height={200} /><details><summary>Cannot scan it?</summary><p className="mono" style={{ overflowWrap: "anywhere" }}>{step.secret.secretKey}</p></details></> : <p>Open your authenticator app and enter the code for Vardren.</p>}
    <div className="field"><label htmlFor="code">Six-digit code</label><input id="code" name="code" className="input mono" inputMode="numeric" autoComplete="one-time-code" required pattern="[0-9 ]{6,7}" autoFocus /></div>{message}<button className="btn" disabled={busy}>{busy ? "Checking…" : "Continue"}</button></form>;
  return <form className="form" onSubmit={details}><div><h1>{platform ? "Platform console" : "Sign in to Vardren"}</h1><p className="muted">{platform ? "For Vardren staff." : "Use the account your company set up for you."}</p></div>{dev && <p className="note">Development sign-in: no password is checked.</p>}
    {!platform && known && <p className="known"><span>Organisation <strong>{org}</strong></span><button type="button" className="link" onClick={() => { setKnown(false); setOrg(""); setTimeout(() => document.getElementById("org")?.focus(), 0); }}>Change</button></p>}
    {!platform && !known && <div className="field"><label htmlFor="org">Organisation code</label><input id="org" name="org" className="input" required value={org} onChange={(e) => setOrg(e.target.value)} autoCapitalize="none" autoComplete="organization" spellCheck={false} aria-describedby="org-h" /><span id="org-h" className="hint">It is in your invitation email.</span></div>}
    {!dev && config.googleClientId && <GoogleButton clientId={config.googleClientId} onCredential={google} />}
    <div className="field"><label htmlFor="email">Work email</label><input id="email" name="email" type="email" className="input" autoComplete="username" required /></div>
    {!dev && <div className="field"><span className="over"><label htmlFor="password">Password</label><button type="button" className="link" onClick={forgot}>Forgotten it?</button></span><span className="secret"><input id="password" name="password" type={shown ? "text" : "password"} className="input" autoComplete="current-password" autoCapitalize="none" spellCheck={false} required /><button type="button" onClick={() => setShown(!shown)} aria-label={shown ? "Hide password" : "Show password"}>{shown ? "Hide" : "Show"}</button></span></div>}
    {message}<button className="btn" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button></form>;
}
