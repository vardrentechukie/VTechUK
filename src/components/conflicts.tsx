import { CircleAlert, Info, OctagonX } from "lucide-react";
import { helpFor } from "@/domain/conflict-help";
import type { Conflict } from "@/domain/shift-eligibility";

export type Counted = Conflict & { times?: number };
/** Everything the rota rules found: what is wrong, which rule says so, what to do, and whether a manager may go ahead. */
export function Conflicts({ list, notes = [] }: { list: readonly Counted[]; notes?: readonly string[] }) {
  if (!list.length && !notes.length) return null;
  return <ul className="conflicts">{[...list].sort((a, b) => Number(b.blocking) - Number(a.blocking)).map((c) => { const h = helpFor(c.rule); return <li key={c.rule + c.message} className={c.blocking ? "stop" : "warn"}>{c.blocking ? <OctagonX aria-hidden /> : <CircleAlert aria-hidden />}<div><p><strong>{h.title}</strong> <span className="kind">{c.blocking ? "Stops the shift" : "Warning"}</span>{c.times && c.times > 1 && <span className="small"> {c.times} shifts</span>}</p><p>{c.message}</p><p className="small">{h.fix} {c.blocking ? "This cannot be overridden." : "You can go ahead if you give a reason."} <span className="from">Rule: {h.from}.</span></p></div></li>; })}
    {notes.map((n) => <li key={n} className="info"><Info aria-hidden /><div><p>{n}</p></div></li>)}</ul>;
}
/** The same problem on many shifts, once, with how many it touches. */
export const gather = (lists: readonly (readonly Conflict[])[]): Counted[] => { const by = new Map<string, Counted>(); for (const list of lists) for (const c of list) { const had = by.get(c.rule); by.set(c.rule, had ? { ...had, blocking: had.blocking || c.blocking, times: (had.times ?? 1) + 1 } : { ...c, times: 1 }); } return [...by.values()]; };
