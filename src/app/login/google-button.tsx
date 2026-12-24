"use client";
import { useEffect, useRef, useState } from "react";
type Gsi = { initialize(o: { client_id: string; callback: (r: { credential: string }) => void; use_fedcm_for_button?: boolean }): void; renderButton(at: HTMLElement, o: Record<string, unknown>): void };
declare global { interface Window { google?: { accounts: { id: Gsi } } } }
/** Google's own button, which its rules require. If Google cannot be reached the password form is still there, so nothing is said. */
export function GoogleButton({ clientId, onCredential }: { clientId: string; onCredential: (idToken: string) => void }) {
  const box = useRef<HTMLDivElement>(null), told = useRef(onCredential), [gone, setGone] = useState(false);
  useEffect(() => { told.current = onCredential; });
  useEffect(() => {
    const draw = () => {
      const g = window.google?.accounts.id;
      if (!g || !box.current) return;
      g.initialize({ client_id: clientId, callback: (r) => told.current(r.credential) });
      box.current.replaceChildren();
      g.renderButton(box.current, { type: "standard", theme: "outline", size: "large", shape: "pill", text: "signin_with", logo_alignment: "center", locale: "en-GB", width: Math.min(400, Math.round(box.current.clientWidth)) });
    };
    if (window.google) { draw(); return; }
    const s = document.createElement("script"); s.src = "https://accounts.google.com/gsi/client"; s.async = true; s.onload = draw; s.onerror = () => setGone(true); document.head.append(s);
  }, [clientId]);
  return gone ? null : <><div ref={box} className="google" /><p className="or">or use your password</p></>;
}
