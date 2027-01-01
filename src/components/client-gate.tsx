"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { post } from "@/lib/client";
/** Clients have no password. Each sign-in is a code sent to the address their login was agreed for. */
export function ClientGate({ org }: { org: string }) {
  const router = useRouter(), [who, setWho] = useState<{ org: string; email: string } | null>(null), [busy, setBusy] = useState(false), [bad, setBad] = useState(""), [note, setNote] = useState(""), [wait, setWait] = useState(0);
  // After a resend, the button comes back after a short wait instead of staying disabled for good.
  useEffect(() => { if (wait <= 0) return; const t = setTimeout(() => setWait((w) => w - 1), 1000); return () => clearTimeout(t); }, [wait]);
  async function run(url: string, body: object, done: () => void) { setBusy(true); setBad(""); const r = await post(url, body); setBusy(false); if (r.ok) done(); else setBad(r.error); }
  if (who) return <form className="form" onSubmit={(e) => { e.preventDefault(); void run("/api/client/open", { ...who, code: String(new FormData(e.currentTarget).get("code")) }, () => router.refresh()); }}><div><h1>Check your email</h1><p className="muted">If {who.email} has a login, a six-digit code is on its way. Each code works for 10 minutes. It can take a few minutes to arrive, and it may be in your junk folder. If none arrives after a few minutes, you may have asked for too many codes: wait 15 minutes, then try again.</p></div>
    <div className="field"><label htmlFor="code">Code</label><input id="code" name="code" className="input mono" inputMode="numeric" autoComplete="one-time-code" pattern="\s*\d{6}\s*" required autoFocus /></div>{bad && <p className="wrong" role="alert">{bad}</p>}<button className="btn" disabled={busy}>Sign in</button>
    <div className="row"><button type="button" className="btn quiet small" disabled={busy || wait > 0} onClick={() => void run("/api/client/code", who, () => { setNote("Another code is on its way."); setWait(30); })}>{wait > 0 ? `Send another code in ${wait}s` : "Send another code"}</button><button type="button" className="btn quiet small" onClick={() => { setWho(null); setBad(""); setNote(""); setWait(0); }}>Change the email</button></div>{note && !bad && <p className="muted small" role="status">{note}</p>}</form>;
  return <form className="form" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget), w = { org: String(f.get("org")), email: String(f.get("email")) }; void run("/api/client/code", w, () => setWho(w)); }}><div><h1>Client sign-in</h1><p className="muted">For the customers of security companies. There is no password: we email you a code.</p></div>
    <div className="field"><label htmlFor="org">Company code</label><input id="org" name="org" className="input" required defaultValue={org} autoCapitalize="none" autoCorrect="off" spellCheck={false} /><span className="hint">Your security company can tell you this.</span></div><div className="field"><label htmlFor="email">Your email</label><input id="email" name="email" type="email" className="input" required autoComplete="email" /></div>
    {bad && <p className="wrong" role="alert">{bad}</p>}<button className="btn" disabled={busy}>{busy ? "Sending…" : "Send me a code"}</button></form>;
}
export function ClientOut() { const router = useRouter(); return <button type="button" className="btn quiet small" onClick={() => void post("/api/client/close", {}).then(() => router.refresh())}>Sign out</button>; }
/** The client signs off a shared form, with an optional note. */
export function ClientSignOff({ id }: { id: string }) {
  const router = useRouter(), [open, setOpen] = useState(false), [note, setNote] = useState(""), [busy, setBusy] = useState(false), [wrong, setWrong] = useState("");
  if (!open) return <button type="button" className="btn soft small" onClick={() => setOpen(true)}>Sign off</button>;
  return <div className="stack" style={{ gap: 8 }}><label className="label" htmlFor={`n${id}`}>Note (optional)</label><input id={`n${id}`} className="input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
    {wrong && <p role="alert" className="wrong">{wrong}</p>}
    <div className="row"><button type="button" className="btn small" disabled={busy} onClick={async () => { setBusy(true); const r = await post("/api/client/signoff", { id, note }); setBusy(false); if (!r.ok) setWrong(r.error); else router.refresh(); }}>{busy ? "Signing…" : "Confirm sign-off"}</button><button type="button" className="btn quiet small" onClick={() => setOpen(false)}>Cancel</button></div></div>;
}

/** The client's reply box in a conversation with their security company. */
export function ClientReply({ channel }: { channel: string }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState("");
  const id = useRef<{ text: string; id: string } | null>(null);
  return <form className="composer convo-composer" onSubmit={async (e) => {
    e.preventDefault();
    const body = text.trim();
    if (!body || busy) return;
    if (id.current?.text !== body) id.current = { text: body, id: crypto.randomUUID() };
    setBusy(true);
    const r = await post("/api/client/chat", { id: id.current.id, channelId: channel, body });
    setBusy(false);
    if (r.ok) { setText(""); setBad(""); id.current = null; router.refresh(); } else setBad(r.error);
  }}>{bad && <p className="wrong" role="alert">{bad}</p>}<div className="composer-row"><textarea className="input" rows={2} aria-label="Write a message" placeholder="Write a message" value={text} maxLength={4000} onChange={(e) => setText(e.target.value)} /><button className="btn yellow" disabled={busy || !text.trim()}>Send</button></div></form>;
}

/** The client reports a fault at the site they are looking at. The office sees it as a work order. */
export function ClientFault({ siteId }: { siteId: string }) {
  const router = useRouter(), [busy, setBusy] = useState(false), [wrong, setWrong] = useState(""), [done, setDone] = useState("");
  return <form className="stack" style={{ gap: 10 }} onSubmit={async (e) => {
    e.preventDefault(); const f = e.currentTarget, d = new FormData(f); setBusy(true); setWrong(""); setDone("");
    const r = await post("/api/client/fault", { siteId, title: String(d.get("title") ?? ""), detail: String(d.get("detail") ?? ""), urgent: d.get("urgent") === "on" });
    setBusy(false); if (!r.ok) { setWrong(r.error); return; } setDone(`Thank you. Your reference is ${(r.data as { reference: string }).reference}.`); f.reset(); router.refresh();
  }}>
    <div className="field"><label htmlFor="fault-title">What is the problem?</label><input id="fault-title" name="title" className="input" required minLength={3} maxLength={160} /></div>
    <div className="field"><label htmlFor="fault-detail">Where exactly, and anything else we should know</label><textarea id="fault-detail" name="detail" className="input" rows={3} maxLength={2000} /></div>
    <label className="check"><input type="checkbox" name="urgent" /> It is urgent: a safety risk, a leak, or the building cannot be secured</label>
    {wrong && <p role="alert" className="wrong">{wrong}</p>}{done && <p role="status" className="good">{done}</p>}
    <div><button className="btn" disabled={busy}>{busy ? "Sending…" : "Report it"}</button></div>
  </form>;
}
