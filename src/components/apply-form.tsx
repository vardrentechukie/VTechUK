"use client";
import { Plus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { post } from "@/lib/client";

type Ref = { key: number; name: string; email: string; organisation: string; relationship: string; from: string; to: string };
const blankRef = (key: number): Ref => ({ key, name: "", email: "", organisation: "", relationship: "", from: "", to: "" });
/** The public job application form. Nothing is kept until it is sent. */
export function ApplyForm({ org, company, roles }: { org: string | null; company: string; roles: string[] }) {
  const [v, setV] = useState({ role: roles.length === 1 ? roles[0] : "", firstName: "", lastName: "", email: "", phone: "", town: "", licence: "", rightToWork: "", availability: "", experience: "", heard: "", consent: false, website: "" });
  const more = useRef(100), [refs, setRefs] = useState<Ref[]>(() => [blankRef(0), blankRef(1)]), [busy, setBusy] = useState(false), [wrong, setWrong] = useState(""), [done, setDone] = useState(false);
  const set = (patch: Partial<typeof v>) => setV((o) => ({ ...o, ...patch })), put = (i: number, patch: Partial<Ref>) => setRefs((r) => r.map((x, n) => (n === i ? { ...x, ...patch } : x)));
  if (done) return <div className="stack"><h2>Thank you</h2><p>Your application has gone to {company}. They will be in touch by email or phone.</p></div>;
  return <form className="form" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setWrong(""); const r = await post("/api/apply", { org, ...v, referees: refs.filter((x) => x.name.trim() || x.email.trim()).map(({ key: _k, ...x }) => x) }); setBusy(false); if (!r.ok) setWrong(r.error); else setDone(true); }}>
    {roles.length > 1 && <div className="field"><label htmlFor="role">Job</label><select id="role" className="input" required value={v.role} onChange={(e) => set({ role: e.target.value })}><option value="" disabled>Choose</option>{roles.map((r) => <option key={r}>{r}</option>)}</select></div>}
    <div className="row" style={{ gap: 12 }}><div className="field" style={{ flex: 1 }}><label htmlFor="fn">First name</label><input id="fn" className="input" required maxLength={80} autoComplete="given-name" value={v.firstName} onChange={(e) => set({ firstName: e.target.value })} /></div><div className="field" style={{ flex: 1 }}><label htmlFor="ln">Last name</label><input id="ln" className="input" required maxLength={80} autoComplete="family-name" value={v.lastName} onChange={(e) => set({ lastName: e.target.value })} /></div></div>
    <div className="field"><label htmlFor="em">Email</label><input id="em" type="email" className="input" required maxLength={200} autoComplete="email" value={v.email} onChange={(e) => set({ email: e.target.value })} /></div>
    <div className="field"><label htmlFor="ph">Phone</label><input id="ph" type="tel" className="input" required maxLength={30} autoComplete="tel" value={v.phone} onChange={(e) => set({ phone: e.target.value })} /></div>
    <div className="field"><label htmlFor="tw">Town or postcode</label><input id="tw" className="input" maxLength={80} autoComplete="postal-code" value={v.town} onChange={(e) => set({ town: e.target.value })} /></div>
    <div className="field"><label htmlFor="li">SIA licence (type and number), if you have one</label><input id="li" className="input" maxLength={80} value={v.licence} onChange={(e) => set({ licence: e.target.value })} /></div>
    <fieldset className="plainset field"><legend className="label">Can you work in the UK?</legend><div className="row">{["Yes", "No", "Not sure"].map((o) => <label key={o} className="check"><input type="radio" name="rtw" required checked={v.rightToWork === o} onChange={() => set({ rightToWork: o })} /><span>{o}</span></label>)}</div></fieldset>
    <div className="field"><label htmlFor="av">When can you work?</label><input id="av" className="input" maxLength={300} placeholder="For example: nights and weekends" value={v.availability} onChange={(e) => set({ availability: e.target.value })} /></div>
    <div className="field"><label htmlFor="ex">Your experience</label><textarea id="ex" className="input" maxLength={4000} value={v.experience} onChange={(e) => set({ experience: e.target.value })} /></div>
    <fieldset className="plainset wide"><legend className="label">Referees</legend><p className="small muted">Recent employers or people who know your work. {company} may email them for a reference.</p>
      <div className="stack" style={{ gap: 12 }}>{refs.map((x, i) => <div key={x.key} className="askrow"><div className="field"><label htmlFor={`rn${x.key}`}>Name</label><input id={`rn${x.key}`} className="input" maxLength={120} value={x.name} onChange={(e) => put(i, { name: e.target.value })} /></div><div className="field"><label htmlFor={`re${x.key}`}>Email</label><input id={`re${x.key}`} type="email" className="input" maxLength={200} value={x.email} onChange={(e) => put(i, { email: e.target.value })} /></div>
        <div className="field"><label htmlFor={`ro${x.key}`}>Company</label><input id={`ro${x.key}`} className="input" maxLength={120} value={x.organisation} onChange={(e) => put(i, { organisation: e.target.value })} /></div><div className="field"><label htmlFor={`rr${x.key}`}>How they know you</label><input id={`rr${x.key}`} className="input" maxLength={120} placeholder="Line manager" value={x.relationship} onChange={(e) => put(i, { relationship: e.target.value })} /></div>
        <div className="field"><label htmlFor={`rf${x.key}`}>From</label><input id={`rf${x.key}`} type="date" className="input" value={x.from} onChange={(e) => put(i, { from: e.target.value })} /></div><div className="field"><label htmlFor={`rt${x.key}`}>Until</label><input id={`rt${x.key}`} type="date" className="input" value={x.to} onChange={(e) => put(i, { to: e.target.value })} /></div>
        <button type="button" className="btn quiet small" onClick={() => setRefs((r) => r.filter((_, n) => n !== i))} aria-label={`Remove referee ${i + 1}`}><Trash2 size={17} /></button></div>)}
        {refs.length < 5 && <div><button type="button" className="btn quiet small" onClick={() => setRefs((r) => [...r, blankRef(more.current++)])}><Plus size={16} aria-hidden />Add a referee</button></div>}</div></fieldset>
    <div className="field"><label htmlFor="hd">Where did you hear about the job? (optional)</label><input id="hd" className="input" maxLength={120} value={v.heard} onChange={(e) => set({ heard: e.target.value })} /></div>
    <div className="sr" aria-hidden><label htmlFor="ws">Website</label><input id="ws" tabIndex={-1} autoComplete="off" value={v.website} onChange={(e) => set({ website: e.target.value })} /></div>
    <label className="check"><input type="checkbox" required checked={v.consent} onChange={(e) => set({ consent: e.target.checked })} /><span>I agree that {company} can keep these details to consider my application, and contact my referees if they take it forward.</span></label>
    {wrong && <p role="alert" className="wrong">{wrong}</p>}
    <button className="btn wide-btn" disabled={busy}>{busy ? "Sending…" : "Send application"}</button>
  </form>;
}

/** The referee's form: short, and it works once. */
export function ReferenceForm({ token, person, from, to }: { token: string; person: string; from: string; to: string }) {
  const [v, setV] = useState({ knewThem: "", from, to, role: "", reasonLeft: "", wouldReemploy: "", comments: "", name: "", position: "", confirm: false });
  const [busy, setBusy] = useState(false), [wrong, setWrong] = useState(""), [done, setDone] = useState(false), set = (patch: Partial<typeof v>) => setV((o) => ({ ...o, ...patch }));
  if (done) return <div className="stack"><h2>Thank you</h2><p>Your reference has been sent. You can close this page.</p></div>;
  return <form className="form" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setWrong(""); const r = await post("/api/reference", { token, ...v, wouldReemploy: v.wouldReemploy || undefined }); setBusy(false); if (!r.ok) setWrong(r.error); else setDone(true); }}>
    <fieldset className="plainset field"><legend className="label">Did {person} work with you?</legend><div className="row">{["Yes", "No"].map((o) => <label key={o} className="check"><input type="radio" name="knew" required checked={v.knewThem === o} onChange={() => set({ knewThem: o })} /><span>{o}</span></label>)}</div></fieldset>
    {v.knewThem !== "No" && <><div className="row" style={{ gap: 12 }}><div className="field" style={{ flex: 1 }}><label htmlFor="f">From</label><input id="f" type="date" className="input" value={v.from} onChange={(e) => set({ from: e.target.value })} /></div><div className="field" style={{ flex: 1 }}><label htmlFor="t">Until</label><input id="t" type="date" className="input" value={v.to} onChange={(e) => set({ to: e.target.value })} /></div></div>
      <div className="field"><label htmlFor="r">Their job</label><input id="r" className="input" maxLength={200} value={v.role} onChange={(e) => set({ role: e.target.value })} /></div>
      <div className="field"><label htmlFor="rl">Why they left</label><input id="rl" className="input" maxLength={500} value={v.reasonLeft} onChange={(e) => set({ reasonLeft: e.target.value })} /></div>
      <fieldset className="plainset field"><legend className="label">Would you employ them again?</legend><div className="row">{["Yes", "No", "Prefer not to say"].map((o) => <label key={o} className="check"><input type="radio" name="again" checked={v.wouldReemploy === o} onChange={() => set({ wouldReemploy: o })} /><span>{o}</span></label>)}</div></fieldset></>}
    <div className="field"><label htmlFor="c">Anything else (optional)</label><textarea id="c" className="input" maxLength={2000} value={v.comments} onChange={(e) => set({ comments: e.target.value })} /></div>
    <div className="row" style={{ gap: 12 }}><div className="field" style={{ flex: 1 }}><label htmlFor="n">Your full name</label><input id="n" className="input" required minLength={3} maxLength={120} value={v.name} onChange={(e) => set({ name: e.target.value })} /></div><div className="field" style={{ flex: 1 }}><label htmlFor="p">Your job title</label><input id="p" className="input" maxLength={120} value={v.position} onChange={(e) => set({ position: e.target.value })} /></div></div>
    <label className="check"><input type="checkbox" required checked={v.confirm} onChange={(e) => set({ confirm: e.target.checked })} /><span>This reference is accurate to the best of my knowledge.</span></label>
    {wrong && <p role="alert" className="wrong">{wrong}</p>}
    <button className="btn wide-btn" disabled={busy}>{busy ? "Sending…" : "Send reference"}</button>
  </form>;
}
