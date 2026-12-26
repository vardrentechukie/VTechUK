"use client";
import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { nextStages, type Stage } from "@/domain/people";
import { act, type Reply } from "@/lib/client";
import { Problem } from "./form";

/** Moves someone along: taken on, ready, suspended, left. Says what will happen before anything does. */
export function StageButtons({ id, version, stage, name, today, joined }: { id: string; version: number; stage: Stage; name: string; today: string; joined: boolean }) {
  const router = useRouter(), box = useRef<HTMLDialogElement>(null), f = useId(), [to, setTo] = useState<(typeof nextStages)[Stage][number] | null>(null), [reason, setReason] = useState(""), [lastDay, setLastDay] = useState(today), [invite, setInvite] = useState(!joined), [busy, setBusy] = useState(false), [bad, setBad] = useState<Extract<Reply, { ok: false }> | null>(null);
  const leaving = to?.to === "left" && stage !== "applicant", ends = to?.to === "left" || to?.to === "suspended", later = leaving && lastDay > today, warned = bad?.code === "warnings";
  async function save() { if (!to) return; setBusy(true); setBad(null); const r = await act("person.stage", { id, version, to: to.to, reason, lastDay: leaving ? lastDay : null, invite: to.to === "onboarding" && invite }); setBusy(false); if (!r.ok) return setBad(r); box.current?.close(); router.refresh(); }
  const what = later ? `${name} can work and sign in until then. The rota refuses shifts after that day. Come back here on their last day to end their access.` : ends ? "Their access ends as soon as you save. Shifts they still have need cover, and their supervisors are told. Records are kept." : to?.to === "active" ? (stage === "suspended" ? "They can sign in and be put on the rota again." : "The rota stops warning that they are new.") : "They use one of your seats, and can be given shifts once their papers are checked.";
  return <>{nextStages[stage].map((n) => <button key={n.to} type="button" className={`btn ${n.tone ?? ""}`} onClick={() => { setTo(n); setReason(""); setBad(null); setLastDay(today); box.current?.showModal(); }}>{n.label}</button>)}
    <dialog ref={box} aria-labelledby={`${f}t`}>{to && <form className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}><div><h2 id={`${f}t`}>{to.label}: {name}</h2><p>{what}</p></div>
      {leaving && <div className="field"><label htmlFor={`${f}d`}>Last day of work</label><input id={`${f}d`} type="date" className="input" required value={lastDay} onChange={(e) => setLastDay(e.target.value)} /></div>}
      {(ends || warned) && <div className="field"><label htmlFor={`${f}r`}>{warned ? "Why are they ready?" : "Reason"}</label><input id={`${f}r`} className="input" required value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} aria-describedby={`${f}h`} /><span id={`${f}h`} className="hint">Kept in the audit trail. Leave out anything about health.</span></div>}
      {to.to === "onboarding" && <label className="check"><input type="checkbox" checked={invite} onChange={(e) => setInvite(e.target.checked)} /><span>Email them a link to choose a password</span></label>}
      {bad && (warned ? <p className="note warnbox" role="alert">{bad.error}</p> : <Problem reply={bad} />)}
      <div className="row"><button className="btn" disabled={busy}>{busy ? "Saving…" : warned ? "Go ahead" : later ? "Save their last day" : to.label}</button><button type="button" className="btn quiet" onClick={() => box.current?.close()}>Cancel</button></div></form>}</dialog></>;
}
