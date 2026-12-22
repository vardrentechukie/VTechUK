"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { getAuth, signInWithEmailAndPassword } from "firebase/auth";
import { getApps, initializeApp } from "firebase/app";

/** Public web configuration only. No secret belongs in NEXT_PUBLIC_ variables. */
function firebaseAuth() {
  const app = getApps()[0] ?? initializeApp({
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
    authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  });
  const auth = getAuth(app);
  const tenant = process.env.NEXT_PUBLIC_IDENTITY_TENANT_ID;
  if (tenant) auth.tenantId = tenant;
  return auth;
}

export function SignInForm({ devMode }: { devMode: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function finish(response: Response) {
    const data = (await response.json().catch(() => ({}))) as { home?: string; error?: string };
    if (!response.ok || !data.home) {
      setError(data.error ?? "Sign-in did not work. Try again.");
      setBusy(false);
      return;
    }
    router.push(data.home);
    router.refresh();
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const form = new FormData(event.currentTarget);
    try {
      if (devMode) {
        const devPrincipal = String(form.get("devPrincipal") ?? "");
        await finish(await fetch("/api/session", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ devPrincipal }) }));
        return;
      }
      const credential = await signInWithEmailAndPassword(firebaseAuth(), String(form.get("email") ?? ""), String(form.get("password") ?? ""));
      const idToken = await credential.user.getIdToken();
      await finish(await fetch("/api/session", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ idToken }) }));
    } catch {
      setError("Those details did not match. Check them and try again.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="card" style={{ maxWidth: 420, margin: "3rem auto" }}>
      {devMode ? (
        <>
          <p className="notice">Development sign-in. Off in production.</p>
          <label htmlFor="devPrincipal">Development principal</label>
          <input id="devPrincipal" name="devPrincipal" placeholder="dev:ORG_ID:subject:supervisor:SITE_ID" required />
        </>
      ) : (
        <>
          <label htmlFor="email">Work email</label>
          <input id="email" name="email" type="email" autoComplete="username" required />
          <label htmlFor="password">Password</label>
          <input id="password" name="password" type="password" autoComplete="current-password" required />
        </>
      )}
      <div className="actions">
        <button className="btn" type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}
