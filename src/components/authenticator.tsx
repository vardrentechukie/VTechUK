"use client";
import { useEffect, useState } from "react";
/** The picture to scan, and the key for someone setting it up on the phone they are holding. */
export function SetUp({ secret, address }: { secret: string; address: string }) {
  const [qr, setQr] = useState(""), [copied, setCopied] = useState(false);
  useEffect(() => { let here = true; void import("qrcode").then(({ toDataURL }) => toDataURL(address, { margin: 1, width: 200 })).then((d) => { if (here) setQr(d); }); return () => { here = false; }; }, [address]);
  return <><p>Scan this with an authenticator app, such as Google Authenticator, Microsoft Authenticator or 1Password. Then enter the six-digit code it shows.</p>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <div style={{ minHeight: 200 }}>{qr && <img src={qr} alt="QR code for your authenticator app" width={200} height={200} />}</div>
    <details><summary>On this phone, or cannot scan it?</summary><div className="stack" style={{ gap: 10, marginTop: 10 }}><p className="small">Copy this key, then choose “Enter a setup key” in the app.</p><p className="mono" style={{ overflowWrap: "anywhere" }}>{secret.replace(/(.{4})(?=.)/g, "$1 ")}</p><div className="row"><button type="button" className="btn soft small" onClick={() => void navigator.clipboard.writeText(secret).then(() => setCopied(true)).catch(() => undefined)}>{copied ? "Copied" : "Copy key"}</button><a className="btn soft small" href={address}>Open in my app</a></div></div></details>
    <div className="field"><label htmlFor="code">Six-digit code</label><input id="code" name="code" className="input mono" inputMode="numeric" autoComplete="one-time-code" required pattern="[0-9 ]{6,7}" /></div></>;
}
export function RecoveryCodes({ codes }: { codes: string[] }) {
  const [copied, setCopied] = useState(false);
  return <div className="stack" style={{ gap: 12 }}><p>If you lose your phone, one of these gets you in. Each works once. Keep them somewhere safe that is not your phone. <strong>They are not shown again.</strong></p>
    <ul className="mono codes">{codes.map((c) => <li key={c}>{c}</li>)}</ul><div><button type="button" className="btn soft small" onClick={() => void navigator.clipboard.writeText(codes.join("\n")).then(() => setCopied(true)).catch(() => undefined)}>{copied ? "Copied" : "Copy all"}</button></div></div>;
}
