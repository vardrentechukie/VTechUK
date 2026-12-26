"use client";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState, type FormEvent } from "react";
import { guessKind, shiftKinds, type ShiftKind } from "@/domain/roster";
import { act, type Reply } from "@/lib/client";
import type { Conflict } from "@/domain/shift-eligibility";
import type { RotaChoices } from "@/server/roster";
import { Conflicts } from "./conflicts";
import { Problem } from "./form";

/** One shift as the screens use it: London date and times, already worked out on the server. */
export type Cell = { id: string; version: number; personId: string | null; person: string | null; siteId: string; site: string; date: string; start: string; end: string; breakMinutes: number; status: string; kind: ShiftKind; role: string; qualifications: string[]; instructions: string; overtime: boolean; answer: string | null; warnings: number; wanted: number; swap: string | null };
export type Draft = Pick<Cell, "personId" | "siteId" | "date" | "start" | "end" | "breakMinutes" | "kind" | "role" | "qualifications" | "instructions" | "overtime"> & { id?: string; version?: number };
export type EditorChoices = Pick<RotaChoices, "people" | "roles" | "qualifications"> & { sites: { id: string; name: string }[]; templates: { id: string; name: string; start: string; end: string; breakMinutes: number; kind: ShiftKind; role: string; qualifications: string[]; instructions: string; siteId: string | null; headcount: number }[] };
export const blank = (x: Partial<Draft> = {}): Draft => ({ personId: null, siteId: "", date: "", start: "07:00", end: "19:00", breakMinutes: 0, kind: "day", role: "", qualifications: [], instructions: "", overtime: false, ...x });
export const covers = (x: { siteIds: string[]; every: boolean }, siteId: string) => !siteId || x.every || x.siteIds.includes(siteId);

/** The details every shift has. Used here, in the rota builder, and nowhere else twice. */
export function DetailFields({ value, set, choices }: { value: Pick<Draft, "role" | "qualifications" | "instructions" | "overtime">; set: (x: Partial<Draft>) => void; choices: Pick<EditorChoices, "roles" | "qualifications"> }) {
  const id = useId(), known = [...new Set([...choices.qualifications, ...value.qualifications])];
  return <><div className="field"><label htmlFor={`${id}r`}>Role <span className="muted">(optional)</span></label><input id={`${id}r`} className="input" list={`${id}l`} value={value.role} maxLength={80} onChange={(e) => set({ role: e.target.value })} /><datalist id={`${id}l`}>{choices.roles.map((r) => <option key={r} value={r} />)}</datalist></div>
    {known.length > 0 && <fieldset className="field wide plainset"><legend className="label">Qualifications they must hold</legend><div className="row" style={{ gap: "2px 20px" }}>{known.map((q) => <label key={q} className="check"><input type="checkbox" checked={value.qualifications.includes(q)} onChange={(e) => set({ qualifications: e.target.checked ? [...value.qualifications, q] : value.qualifications.filter((x) => x !== q) })} /><span>{q}</span></label>)}</div><span className="hint">Anyone without one that is checked and in date is blocked.</span></fieldset>}
    <div className="field wide"><label htmlFor={`${id}n`}>Notes for the officer <span className="muted">(optional)</span></label><textarea id={`${id}n`} className="input short" value={value.instructions} maxLength={2000} onChange={(e) => set({ instructions: e.target.value })} /></div>
    <label className="check wide"><input type="checkbox" checked={value.overtime} onChange={(e) => set({ overtime: e.target.checked })} /><span>Pay as overtime</span></label></>;
}
export function TimeFields({ value, set, label = "" }: { value: Pick<Draft, "start" | "end" | "breakMinutes">; set: (x: Partial<Draft>) => void; label?: string }) {
  const id = useId(), next = value.end <= value.start, timed = (x: Partial<Draft>) => set({ ...x, kind: guessKind(x.start ?? value.start, x.end ?? value.end) });
  return <><div className="field"><label htmlFor={`${id}s`}>{label}Starts</label><input id={`${id}s`} type="time" className="input" required value={value.start} onChange={(e) => timed({ start: e.target.value })} /></div>
    <div className="field"><label htmlFor={`${id}e`}>{label}Ends</label><input id={`${id}e`} type="time" className="input" required value={value.end} onChange={(e) => timed({ end: e.target.value })} aria-describedby={`${id}h`} /><span id={`${id}h`} className="hint">{next && value.end ? "The next day" : "The same day"}</span></div>
    <div className="field"><label htmlFor={`${id}b`}>Unpaid break (minutes)</label><input id={`${id}b`} type="number" min={0} max={240} className="input" value={value.breakMinutes} onChange={(e) => set({ breakMinutes: Number(e.target.value) })} /></div></>;
}

/** Adds or changes one shift. Whatever was typed stays after a refusal, and warnings ask for a reason before anything is saved. */
export function ShiftEditor({ start, choices, first = null, done, close }: { start: Draft; choices: EditorChoices; /** What the server said when this change was tried by dragging. */ first?: Extract<Reply, { ok: false }> | null; done?: () => void; close?: () => void }) {
  const router = useRouter(), id = useId(), [v, setV] = useState(start), [headcount, setHeadcount] = useState(1), [draft, setDraft] = useState(false), [reason, setReason] = useState(""), [busy, setBusy] = useState(false), [bad, setBad] = useState(first);
  const set = (x: Partial<Draft>) => { setV((y) => ({ ...y, ...x })); if (bad) setBad(null); }, warned = bad?.code === "warnings", people = choices.people.filter((x) => covers(x, v.siteId) || x.id === v.personId);
  // Checked as it is filled in, so a problem is seen before anyone presses save. The server checks again when it is saved.
  const [seen, setSeen] = useState<{ key: string; problems: Conflict[]; notes: string[] } | null>(null), ready = Boolean(v.personId && v.siteId && v.date && v.start && v.end), key = JSON.stringify([v.id, v.siteId, v.personId, v.date, v.start, v.end, v.breakMinutes, v.qualifications]);
  useEffect(() => { if (!ready) return; let live = true; const t = setTimeout(async () => { const [id, siteId, personId, date, start, end, breakMinutes, qualifications] = JSON.parse(key); const r = await act<{ problems: Conflict[]; notes: string[] }>("shift.check", { id: id ?? null, siteId, personId, date, start, end, breakMinutes, qualifications }); if (live && r.ok) setSeen({ key, ...r.data }); }, 350); return () => { live = false; clearTimeout(t); }; }, [ready, key]);
  const known = ready && seen?.key === key ? seen : null, problems = bad?.conflicts ?? known?.problems ?? [], blocked = problems.some((c) => c.blocking), who = choices.people.find((x) => x.id === v.personId)?.name;
  async function save(e: FormEvent) {
    e.preventDefault(); setBusy(true);
    const reply = v.id ? await act("shift.change", { ...v, reason }) : await act("shift.create", { ...v, headcount: v.personId ? 1 : headcount, draft, reason });
    setBusy(false);
    if (!reply.ok) return setBad(reply);
    router.refresh(); done?.();
  }
  return <form className="form two" onSubmit={save} noValidate={false}>
    {!v.id && choices.templates.length > 0 && <div className="field wide"><label htmlFor={`${id}t`}>Start from a template <span className="muted">(optional)</span></label><select id={`${id}t`} className="input" defaultValue="" onChange={(e) => { const t = choices.templates.find((x) => x.id === e.target.value); if (t) { set({ start: t.start, end: t.end, breakMinutes: t.breakMinutes, kind: t.kind, role: t.role, qualifications: t.qualifications, instructions: t.instructions, ...(t.siteId && { siteId: t.siteId }) }); setHeadcount(t.headcount); } }}><option value="">Choose</option>{choices.templates.map((t) => <option key={t.id} value={t.id}>{t.name}, {t.start} to {t.end}</option>)}</select></div>}
    <div className="field"><label htmlFor={`${id}x`}>Site</label><select id={`${id}x`} className="input" required value={v.siteId} onChange={(e) => set({ siteId: e.target.value })}><option value="" disabled>Choose</option>{choices.sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
    <div className="field"><label htmlFor={`${id}p`}>Person</label><select id={`${id}p`} className="input" value={v.personId ?? ""} onChange={(e) => set({ personId: e.target.value || null })}><option value="">Nobody yet: open shift</option>{people.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
    <div className="field"><label htmlFor={`${id}d`}>Date</label><input id={`${id}d`} type="date" className="input" required value={v.date} onChange={(e) => set({ date: e.target.value })} /></div>
    <TimeFields value={v} set={set} />
    <div className="field"><label htmlFor={`${id}k`}>Shift type</label><select id={`${id}k`} className="input" value={v.kind} onChange={(e) => set({ kind: e.target.value as ShiftKind })}>{shiftKinds.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
    <DetailFields value={v} set={set} choices={choices} />
    {!v.id && !v.personId && <div className="field"><label htmlFor={`${id}c`}>How many officers</label><input id={`${id}c`} type="number" min={1} max={50} className="input" value={headcount} onChange={(e) => setHeadcount(Number(e.target.value))} /></div>}
    {!v.id && <label className="check wide"><input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} /><span>Keep it as a draft, so nobody is told yet</span></label>}
    {ready && <div className="wide checkbox" role="status" aria-live="polite">{!known && !bad ? <p className="small muted">Checking whether {who ?? "they"} can work it…</p> : problems.length ? <><h3>{blocked ? `${who ?? "They"} cannot work this shift` : "Check this first"}</h3><Conflicts list={problems} notes={known?.notes} /></> : <><p className="state good">Clear to work</p><Conflicts list={[]} notes={known?.notes} /></>}</div>}
    {!blocked && (warned || reason || problems.length > 0) && <div className="field wide"><label htmlFor={`${id}w`}>Why is it all right to go ahead?</label><input id={`${id}w`} className="input" value={reason} aria-invalid={warned && reason.trim().length < 5 ? true : undefined} onChange={(e) => setReason(e.target.value)} /><span className="hint">Kept with the shift, on their profile and in the audit trail, with your name.</span></div>}
    {bad && !(ready && bad.conflicts?.length) && <div className="wide note bad" role="alert"><Problem reply={bad} /></div>}
    <div className="wide row"><button className="btn" disabled={busy}>{busy ? "Checking…" : warned || (!blocked && problems.length > 0 && reason) ? "Go ahead and save" : v.id ? "Save changes" : draft ? "Save draft" : "Save and publish"}</button>{close && <button type="button" className="btn quiet" onClick={close}>Close</button>}</div>
  </form>;
}
