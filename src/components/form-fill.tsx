"use client";
import { Check, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { check, unansweredIn, type FormQuestion } from "@/domain/forms";
import { flush, queueAction, queueFile } from "@/lib/outbox";
import { mimeOf } from "@/lib/client";
import { say } from "./field";

type Site = { id: string; name: string };
/**
 * Filling in one of the company's forms on the phone. Large Yes and No buttons, a number pad for readings, and a warning beside any answer
 * that is not all right, before it is sent. It is kept on the phone as it is filled in, and it sends when there is signal.
 */
export function FormFill({ person, form, sites, here }: { person: string; form: { id: string; name: string; guidance: string; questions: FormQuestion[]; needs_photo: boolean; site_ids: string[] }; sites: Site[]; here: string }) {
  const usable = form.site_ids.length ? sites.filter((s) => form.site_ids.includes(s.id)) : sites;
  const store = `vardren.form.${person}.${form.id}`;
  const blank = { siteId: usable.some((s) => s.id === here) ? here : usable.length === 1 ? usable[0].id : "", answers: {} as Record<string, string>, notes: "" };
  const [v, setV] = useState(blank), [files, setFiles] = useState<File[]>([]), [busy, setBusy] = useState(false), [wrong, setWrong] = useState("");
  const [end, setEnd] = useState<ReturnType<typeof say> | null>(null), picker = useRef<HTMLInputElement>(null);
  useEffect(() => { const t = setTimeout(() => { try { const kept = localStorage.getItem(store); if (kept) setV((now) => ({ ...now, ...JSON.parse(kept) })); } catch { /* no draft */ } }, 0); return () => clearTimeout(t); }, [store]);
  const set = (patch: Partial<typeof v>) => setV((old) => { const next = { ...old, ...patch }; try { localStorage.setItem(store, JSON.stringify(next)); } catch { /* storage full */ } return next; });
  const answer = (q: string, a: string) => set({ answers: { ...v.answers, [q]: a } });
  const list = form.questions.map((x) => ({ q: x.q, a: v.answers[x.q] ?? "" })).filter((x) => x.a.trim());
  const { problems } = check(form.questions, list), bad = new Map(problems.map((x) => [x.q, x.why]));
  async function send(e: React.FormEvent) {
    e.preventDefault(); setWrong("");
    const missed = unansweredIn(form.questions, list);
    if (missed) return setWrong(`Answer this first: ${missed}`);
    if (form.needs_photo && !files.length) return setWrong("Add a photo first.");
    if (!v.siteId) return setWrong("Choose the site.");
    setBusy(true);
    const id = crypto.randomUUID();
    await queueAction(person, form.name, "record.create", { id, type: "form_submission", siteId: v.siteId, title: form.name, body: v.notes, form: { templateId: form.id, answers: list } });
    for (const f of files) await queueFile(person, id, f, mimeOf(f));
    try { localStorage.removeItem(store); } catch { /* none */ }
    const r = say(await flush(person), id);
    setBusy(false); setEnd(r); setV(blank); setFiles([]);
    document.getElementById("page")?.scrollTo({ top: 0 });
  }
  if (end) return <div className={`next ${end.state === "refused" ? "alarm" : ""}`} role="status"><h2>{end.state === "sent" ? "Sent" : end.state === "kept" ? "Saved on this phone" : "Not accepted"}</h2><p>{end.state === "sent" ? <>Your reference is <span className="mono strong">{end.reference}</span>.{problems.length > 0 && " The problems you found have gone to your supervisor."}</> : end.why}</p><a className="btn" href="/field">Done</a><button className="btn quiet" onClick={() => setEnd(null)}>Fill in another</button></div>;
  return <form className="form fill" onSubmit={send}>
    {form.guidance && <p className="muted">{form.guidance}</p>}
    {usable.length !== 1 && <div className="field"><label htmlFor="site">Site</label><select id="site" className="input" required value={v.siteId} onChange={(e) => set({ siteId: e.target.value })}><option value="" disabled>Choose</option>{usable.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>}
    {form.questions.map((x, i) => { const a = v.answers[x.q] ?? "", why = bad.get(x.q), id = `fq${i}`;
      return <div key={x.q} className={`field fq ${why ? "bad" : ""}`}><span className="label" id={`${id}l`}>{x.q}{!x.required && <span className="muted"> (optional)</span>}</span>
        {x.type === "yesno" && <div className="yesno" role="radiogroup" aria-labelledby={`${id}l`}>{["Yes", "No"].map((o) => <button key={o} type="button" role="radio" aria-checked={a === o} className={a === o ? "on" : ""} onClick={() => answer(x.q, a === o ? "" : o)}>{o === "Yes" ? <Check aria-hidden /> : <X aria-hidden />}{o}</button>)}</div>}
        {x.type === "number" && <div className="row" style={{ gap: 8, alignItems: "center" }}><input id={id} aria-labelledby={`${id}l`} className="input" inputMode="decimal" value={a} onChange={(e) => answer(x.q, e.target.value.replace(/[^\d.-]/g, ""))} style={{ maxWidth: 160 }} />{x.unit && <span>{x.unit}</span>}{(x.min !== null || x.max !== null) && <span className="small muted">{x.min !== null && x.max !== null ? `${x.min} to ${x.max}` : x.min !== null ? `${x.min} or more` : `${x.max} or less`} is all right</span>}</div>}
        {x.type === "choice" && <div className="choices" role="radiogroup" aria-labelledby={`${id}l`}>{x.options.map((o) => <button key={o} type="button" role="radio" aria-checked={a === o} className={a === o ? "on" : ""} onClick={() => answer(x.q, a === o ? "" : o)}>{o}</button>)}</div>}
        {x.type === "text" && <input id={id} aria-labelledby={`${id}l`} className="input" maxLength={1000} value={a} onChange={(e) => answer(x.q, e.target.value)} />}
        {why && <span className="small fq-why" role="status">{why}. This goes to your supervisor when you send it.</span>}</div>; })}
    <div className="field"><label htmlFor="notes">Anything else (optional)</label><textarea id="notes" className="input" maxLength={20000} value={v.notes} onChange={(e) => set({ notes: e.target.value })} /></div>
    <div className="field"><span className="label">Photos{form.needs_photo ? "" : " (optional)"}</span><input ref={picker} type="file" className="sr" tabIndex={-1} aria-label="Add photos" multiple accept="image/*" capture="environment" onChange={(e) => { const picked = [...(e.target.files ?? [])]; setFiles((l) => [...l, ...picked].slice(0, 10)); e.target.value = ""; }} />
      {files.map((f, i) => <div key={i} className="note row between"><span style={{ overflowWrap: "anywhere" }}>{f.name}</span><button type="button" className="link" onClick={() => setFiles((l) => l.filter((_, n) => n !== i))}>Remove</button></div>)}
      <button type="button" className="btn quiet" onClick={() => picker.current?.click()}>Take or add a photo</button></div>
    {wrong && <p role="alert" className="wrong">{wrong}</p>}
    <button className="btn wide-btn" disabled={busy}>{busy ? "Sending…" : problems.length ? `Send with ${problems.length} ${problems.length === 1 ? "problem" : "problems"}` : "Send"}</button>
    <p className="small muted">Kept on this phone as you fill it in.</p>
  </form>;
}
