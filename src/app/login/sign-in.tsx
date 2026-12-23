"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Auth, MultiFactorResolver, TotpSecret, User } from "firebase/auth";
import { post } from "@/lib/client";

export type PublicConfig = { apiKey: string; authDomain: string; projectId: string; emulator: string };
type Step = { is: "details" } | { is: "code"; resolver: MultiFactorResolver } | { is: "enrol"; user: User; secret: TotpSecret; qr: string };
const plain: Record<string, string> = {
  "auth/too-many-requests": "Too many attempts. Wait a few minutes and try again.", "auth/network-request-failed": "No connection. Check your signal and try again.", "auth/user-disabled": "This account has been switched off. Ask your administrator.",
  "auth/invalid-verification-code": "That code is not right. Use the newest code in your app.", "auth/code-expired": "That code has run out. Use the newest code in your app.", "auth/unverified-email": "Use the link in your invitation email first, then sign in.",
};
export function SignIn({ config, dev, platform, next }: { config: PublicConfig; dev: boolean; platform: boolean; next: string }) {
  const auth = useRef<Auth | null>(null);
  const [step, setStep] = useState<Step>({ is: "details" });
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; good?: boolean } | null>(null);
  const [org, setOrg] = useState("");
  useEffect(() => { const t = setTimeout(() => setOrg((typed) => typed || (document.getElementById("org") as HTMLInputElement | null)?.value || (localStorage.getItem("vardren.org") ?? "")), 0); return () => clearTimeout(t); }, []);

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
  const run = (work: (f: FormData) => Promise<void>) => async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setSaid(null);
    try { await work(f); } catch (error) {
      const code = (error as { code?: string }).code ?? "";
      if (code === "auth/multi-factor-auth-required") { const { sdk, auth: a } = await firebase(); setStep({ is: "code", resolver: sdk.getMultiFactorResolver(a, error as Parameters<typeof sdk.getMultiFactorResolver>[1]) }); }
      else setSaid({ text: plain[code] ?? (code ? "Those details do not match an account. Check them and try again." : (error as Error).message || "Sign-in did not work. Try again.") });
    }
    setBusy(false);
  };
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
  if (step.is !== "details") return <form className="form" onSubmit={code}><h2>{step.is === "enrol" ? "Set up your authenticator app" : "Enter your code"}</h2>
    {step.is === "enrol" ? <><p>Your role needs a second step to sign in. Scan this with an authenticator app, then enter the six-digit code it shows.</p>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={step.qr} alt="QR code for your authenticator app" width={200} height={200} /><details><summary>Cannot scan it?</summary><p className="mono" style={{ overflowWrap: "anywhere" }}>{step.secret.secretKey}</p></details></> : <p>Open your authenticator app and enter the code for Vardren.</p>}
    <div className="field"><label htmlFor="code">Six-digit code</label><input id="code" name="code" className="input mono" inputMode="numeric" autoComplete="one-time-code" required pattern="[0-9 ]{6,7}" autoFocus /></div>{message}<button className="btn" disabled={busy}>{busy ? "Checking…" : "Continue"}</button></form>;
  return <form className="form" onSubmit={details}><h2 style={{ fontSize: 24 }}>{platform ? "Platform console" : "Sign in"}</h2>{dev && <p className="note">Development sign-in: no password is checked.</p>}
    {!platform && <div className="field"><label htmlFor="org">Organisation code</label><input id="org" name="org" className="input" required value={org} onChange={(e) => setOrg(e.target.value)} autoCapitalize="none" autoComplete="organization" spellCheck={false} aria-describedby="org-h" /><span id="org-h" className="hint">It is in your invitation email.</span></div>}
    <div className="field"><label htmlFor="email">Work email</label><input id="email" name="email" type="email" className="input" autoComplete="username" required /></div>
    {!dev && <div className="field"><label htmlFor="password">Password</label><input id="password" name="password" type="password" className="input" autoComplete="current-password" required /></div>}
    {message}<button className="btn" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>{!dev && <button type="button" className="link" style={{ justifySelf: "start" }} onClick={forgot}>I have forgotten my password</button>}</form>;
}
