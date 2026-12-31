"use client";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import { formQuestionTypes, type FormQuestion, type starterForms } from "@/domain/forms";
import { ActionForm, type Option } from "./form";

type Draft = { key: number; q: string; type: FormQuestion["type"]; required: boolean; options: string; pass: "yes" | "no" | ""; min: string; max: string; unit: string; fail: string[] };
const draft = (key: number, q?: Partial<FormQuestion>): Draft => ({ key, q: q?.q ?? "", type: q?.type ?? "yesno", required: q?.required ?? true, options: q?.options?.join("\n") ?? "", pass: q?.pass ?? (q?.type && q.type !== "yesno" ? "" : "yes"), min: q?.min?.toString() ?? "", max: q?.max?.toString() ?? "", unit: q?.unit ?? "", fail: q?.fail ?? [] });
const lines = (v: string) => v.split("\n").map((o) => o.trim()).filter(Boolean);

/** One form: who can use it, what it asks, and what a good answer is. */
export function FormBuilder({ of: t, sites, start }: { of?: { id: string; version: number; name: string; guidance: string; site_ids: string[]; questions: FormQuestion[]; needs_photo: boolean; client_visible: boolean }; sites: Option[]; start?: (typeof starterForms)[number] }) {
  // Keys and ids are the same on the server and in the browser, and unique when several builders share a page.
  const uid = useId(), more = useRef(1000);
  const [asks, setAsks] = useState<Draft[]>(() => t?.questions.map((q, i) => draft(i, q)) ?? start?.questions.map((q, i) => draft(i, q)) ?? [draft(0)]);
  const put = (i: number, patch: Partial<Draft>) => setAsks((a) => a.map((x, n) => (n === i ? { ...x, ...patch } : x))), move = (i: number, by: number) => setAsks((a) => { const b = [...a]; [b[i], b[i + by]] = [b[i + by], b[i]]; return b; });
  const questions = asks.filter((x) => x.q.trim()).map((x) => ({ q: x.q, type: x.type, required: x.required, options: x.type === "choice" ? lines(x.options) : [], pass: x.type === "yesno" ? x.pass : "", min: x.type === "number" ? x.min : "", max: x.type === "number" ? x.max : "", unit: x.type === "number" ? x.unit : "", fail: x.type === "choice" ? x.fail.filter((f) => lines(x.options).includes(f)) : [] }));
  return <ActionForm two target={{ action: "form.template" }} submit={t ? "Save form" : "Add form"} saved={t ? "Saved" : "Added"} extra={{ ...(t && { id: t.id, version: t.version }), questions }}
    fields={[{ name: "name", label: "Name", required: true, value: t?.name ?? start?.name, placeholder: "Lock-up check" }, { name: "siteIds", label: "Sites. Leave empty for all of them", type: "checks", value: t?.site_ids, options: sites },
      { name: "guidance", label: "What officers are told", type: "long", value: t?.guidance, hint: "Shown at the top of the form." },
      { name: "needsPhoto", label: "A photo must be added", type: "check", value: t?.needs_photo ?? false }, { name: "clientVisible", label: "The client can see these and sign them off", type: "check", value: t?.client_visible ?? false }]}>
    <fieldset className="plainset wide"><legend className="label">Questions</legend><div className="stack" style={{ gap: 10 }}>{asks.map((x, i) => <div key={x.key} className="askrow">
      <div className="field"><label htmlFor={`${uid}q${x.key}`}>Question {i + 1}</label><input id={`${uid}q${x.key}`} className="input" value={x.q} maxLength={200} onChange={(e) => put(i, { q: e.target.value })} /></div>
      <div className="field"><label htmlFor={`${uid}t${x.key}`}>Answer</label><select id={`${uid}t${x.key}`} className="input" value={x.type} onChange={(e) => put(i, { type: e.target.value as Draft["type"] })}>{Object.entries(formQuestionTypes).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
      {x.type === "yesno" && <div className="field"><label htmlFor={`${uid}p${x.key}`}>All right if the answer is</label><select id={`${uid}p${x.key}`} className="input" value={x.pass} onChange={(e) => put(i, { pass: e.target.value as Draft["pass"] })}><option value="yes">Yes</option><option value="no">No</option><option value="">Either</option></select></div>}
      {x.type === "number" && <div className="row" style={{ gap: 8, alignItems: "end" }}><div className="field"><label htmlFor={`${uid}mn${x.key}`}>Lowest all right</label><input id={`${uid}mn${x.key}`} className="input" inputMode="decimal" value={x.min} onChange={(e) => put(i, { min: e.target.value })} /></div><div className="field"><label htmlFor={`${uid}mx${x.key}`}>Highest all right</label><input id={`${uid}mx${x.key}`} className="input" inputMode="decimal" value={x.max} onChange={(e) => put(i, { max: e.target.value })} /></div><div className="field"><label htmlFor={`${uid}u${x.key}`}>Unit</label><input id={`${uid}u${x.key}`} className="input" maxLength={20} value={x.unit} placeholder="°C" onChange={(e) => put(i, { unit: e.target.value })} /></div></div>}
      {x.type === "choice" && <><div className="field"><label htmlFor={`${uid}o${x.key}`}>Choices, one on each line</label><textarea id={`${uid}o${x.key}`} className="input" rows={3} value={x.options} onChange={(e) => put(i, { options: e.target.value })} /></div>
        {lines(x.options).length > 1 && <fieldset className="plainset"><legend className="label small">Which mean there is a problem?</legend>{lines(x.options).map((o) => <label key={o} className="check"><input type="checkbox" checked={x.fail.includes(o)} onChange={(e) => put(i, { fail: e.target.checked ? [...x.fail, o] : x.fail.filter((f) => f !== o) })} /><span>{o}</span></label>)}</fieldset>}</>}
      <label className="check"><input type="checkbox" checked={x.required} onChange={(e) => put(i, { required: e.target.checked })} /><span>Must answer</span></label>
      <span className="row" style={{ gap: 2 }}><button type="button" className="btn quiet small" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move question ${i + 1} up`}><ArrowUp size={17} /></button><button type="button" className="btn quiet small" disabled={i === asks.length - 1} onClick={() => move(i, 1)} aria-label={`Move question ${i + 1} down`}><ArrowDown size={17} /></button><button type="button" className="btn quiet small" onClick={() => setAsks((a) => a.filter((_, n) => n !== i))} aria-label={`Remove question ${i + 1}`}><Trash2 size={17} /></button></span>
    </div>)}{asks.length < 40 && <div><button type="button" className="btn quiet small" onClick={() => setAsks((a) => [...a, draft(more.current++)])}><Plus size={16} aria-hidden />Add a question</button></div>}</div></fieldset>
  </ActionForm>;
}
