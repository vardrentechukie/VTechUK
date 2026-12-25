"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { act, type Reply } from "@/lib/client";
import { ShiftEditor, blank, type Cell, type Draft, type EditorChoices } from "./shift-editor";

const word = (s: Cell): [string, string] => s.status === "draft" ? ["draft", s.personId ? "Draft" : "Open draft"] : s.status === "missed" ? ["missed", s.personId ? "Not started" : "Not filled"] : s.status === "on" ? ["on", "On shift"] : ["finished", "approved", "paid"].includes(s.status) ? ["done", "Completed"] : s.status === "cancelled" ? ["off", "Cancelled"] : !s.personId ? ["open", s.wanted ? `Open, ${s.wanted} asked` : "Open"] : s.answer === "accepted" ? ["sure", "Confirmed"] : ["", "Not confirmed"];
export type GridDay = { date: string; label: string; long: string; today: boolean; outside?: boolean };
export type GridRow = { id: string; name: string; note?: string };
type Opened = { draft: Draft; reply: Extract<Reply, { ok: false }> | null; cell?: Cell };

function Chip({ s, by, open, tab }: { s: Cell; by: "person" | "site"; open: (s: Cell) => void; tab: number }) {
  const [tone, says] = word(s), movable = ["draft", "scheduled"].includes(s.status);
  return <button type="button" tabIndex={tab} className={`slot ${tone}`} draggable={movable} onDragStart={(e) => { e.dataTransfer.setData("text/plain", s.id); e.dataTransfer.effectAllowed = "move"; }} onClick={() => open(s)}
    aria-label={`${s.person ?? "Open shift"}, ${s.site}, ${s.start} to ${s.end}. ${says}.${s.warnings ? " Has accepted warnings." : ""}${s.swap ? " Swap requested." : ""} Open to see or change it.`}>
    <strong>{s.start} to {s.end}</strong><span>{by === "person" ? s.site : s.person ?? "Open shift"}</span><small>{says}{s.overtime && ", overtime"}{s.swap && ", swap asked"}</small></button>;
}
/**
 * The rota as a table: people or sites down the side, days across. A shift can be dragged to another day or row. Everything dragging does can
 * also be done from the form that opens on a shift, so nobody needs a mouse. Arrow keys move between cells.
 */
export function RotaGrid({ days, rows, cells, by, choices, manage }: { days: GridDay[]; rows: GridRow[]; cells: Cell[]; by: "person" | "site"; choices: EditorChoices; manage: boolean }) {
  const router = useRouter(), box = useRef<HTMLDialogElement>(null), table = useRef<HTMLTableElement>(null), [opened, setOpened] = useState<Opened | null>(null), [at, setAt] = useState<[number, number]>([0, 0]), [over, setOver] = useState(""), [says, setSays] = useState("");
  const show = (x: Opened) => setOpened(x), close = () => { box.current?.close(); setOpened(null); };
  useEffect(() => { if (opened && !box.current?.open) box.current?.showModal(); }, [opened]);
  const inRow = (s: Cell, id: string) => (by === "site" ? s.siteId === id : id === "" ? !s.personId : s.personId === id);
  async function drop(e: DragEvent, row: string, date: string) {
    e.preventDefault(); setOver("");
    const s = cells.find((x) => x.id === e.dataTransfer.getData("text/plain"));
    if (!s || !manage) return;
    const to = by === "site" ? { siteId: row } : { personId: row || null };
    if (s.date === date && inRow(s, row)) return;
    setSays("Checking the move…");
    const reply = await act("shift.change", { id: s.id, version: s.version, date, ...to });
    if (reply.ok) { setSays("Moved"); router.refresh(); } else { setSays(""); show({ draft: { ...s, date, ...to }, reply, cell: s }); }
  }
  function keys(e: KeyboardEvent) {
    const step = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
    if (!step) return;
    e.preventDefault();
    const r = Math.max(0, Math.min(rows.length - 1, at[0] + step[0])), c = Math.max(0, Math.min(days.length - 1, at[1] + step[1]));
    setAt([r, c]); table.current?.querySelector<HTMLElement>(`[data-at="${r}-${c}"] button`)?.focus();
  }
  return <><p className="sr" role="status">{says}</p>
    <div className="scroll"><table ref={table} className="rota" onKeyDown={keys} aria-label={`Rota by ${by}. Use the arrow keys to move between days.`}><thead><tr><th scope="col">{by === "site" ? "Site" : "Person"}</th>{days.map((d) => <th key={d.date} scope="col" className={d.today ? "today" : ""} aria-current={d.today ? "date" : undefined}>{d.label}</th>)}</tr></thead>
      <tbody>{rows.map((row, r) => <tr key={row.id} className={row.id === "" ? "openrow" : ""}><th scope="row">{row.name}{row.note && <span className="small muted">{row.note}</span>}</th>{days.map((d, c) => { const here = cells.filter((s) => s.date === d.date && inRow(s, row.id)), tab = at[0] === r && at[1] === c ? 0 : -1, key = `${row.id}${d.date}`;
        return <td key={d.date} data-at={`${r}-${c}`} className={over === key ? "over" : ""} onFocus={() => setAt([r, c])} onDragOver={(e) => { if (manage) { e.preventDefault(); setOver(key); } }} onDragLeave={() => setOver("")} onDrop={(e) => void drop(e, row.id, d.date)}>
          {here.map((s) => <Chip key={s.id} s={s} by={by} tab={tab} open={(x) => show({ draft: x, reply: null, cell: x })} />)}
          {manage && <button type="button" tabIndex={tab} className="add" aria-label={`Add a shift for ${row.name || "nobody yet"}, ${d.long}`} onClick={() => show({ draft: blank({ date: d.date, ...(by === "site" ? { siteId: row.id } : { personId: row.id || null, siteId: choices.sites.length === 1 ? choices.sites[0].id : "" }) }), reply: null })}>+</button>}</td>; })}</tr>)}</tbody></table></div>
    <dialog ref={box} className="drawer" aria-labelledby="edit-shift" onClose={() => setOpened(null)}>{opened && <><div className="row between"><h2 id="edit-shift">{opened.cell ? `${opened.cell.person ?? "Open shift"}, ${opened.cell.site}` : "Add a shift"}</h2>{opened.cell && <a className="btn soft small" href={`/office/shifts/${opened.cell.id}`}>Cover, history and more</a>}</div>
      {!opened.cell || (manage && ["draft", "scheduled"].includes(opened.cell.status)) ? <ShiftEditor key={`${opened.draft.id}${opened.draft.date}${opened.draft.personId}`} start={opened.draft} first={opened.reply} choices={choices} done={close} close={close} />
        : <div className="stack"><p>{opened.cell.start} to {opened.cell.end}. {word(opened.cell)[1]}. This shift can no longer be changed here.</p><div><button type="button" className="btn quiet" onClick={close}>Close</button></div></div>}</>}</dialog></>;
}

/** A month at a glance. Each shift opens the same form as the week. */
export function RotaMonth({ days, cells, choices, manage }: { days: GridDay[]; cells: Cell[]; choices: EditorChoices; manage: boolean }) {
  const box = useRef<HTMLDialogElement>(null), [opened, setOpened] = useState<Cell | null>(null), [all, setAll] = useState<string | null>(null);
  useEffect(() => { if (opened && !box.current?.open) box.current?.showModal(); }, [opened]);
  const close = () => { box.current?.close(); setOpened(null); };
  return <><div className="scroll"><div className="month" role="list" aria-label="Shifts this month">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <span key={d} className="dayname" aria-hidden>{d}</span>)}
    {days.map((d) => { const here = cells.filter((s) => s.date === d.date), shown = all === d.date ? here : here.slice(0, 4); return <div key={d.date} role="listitem" className={`${d.today ? "today" : ""} ${d.outside ? "outside" : ""}`} aria-label={`${d.long}, ${here.length} shifts`}><b>{Number(d.date.slice(8))}</b>
      {shown.map((s) => { const [tone, says] = word(s); return <button key={s.id} type="button" className={`slot thin ${tone}`} onClick={() => setOpened(s)} aria-label={`${s.person ?? "Open shift"}, ${s.site}, ${s.start} to ${s.end}, ${says}`}>{s.start} {s.person ?? "Open"}</button>; })}
      {here.length > shown.length && <button type="button" className="link small" onClick={() => setAll(d.date)}>{here.length - shown.length} more</button>}</div>; })}</div></div>
    <dialog ref={box} className="drawer" aria-labelledby="edit-month" onClose={() => setOpened(null)}>{opened && <><div className="row between"><h2 id="edit-month">{opened.person ?? "Open shift"}, {opened.site}</h2><a className="btn soft small" href={`/office/shifts/${opened.id}`}>Cover, history and more</a></div>{manage && ["draft", "scheduled"].includes(opened.status) ? <ShiftEditor key={opened.id} start={opened} choices={choices} done={close} close={close} /> : <div className="stack"><p>{opened.start} to {opened.end}. {word(opened)[1]}.</p><div><button type="button" className="btn quiet" onClick={close}>Close</button></div></div>}</>}</dialog></>;
}
export function AddShift({ choices, date }: { choices: EditorChoices; date: string }) {
  const box = useRef<HTMLDialogElement>(null), [n, setN] = useState(0), close = () => { box.current?.close(); setN((x) => x + 1); };
  return <><button type="button" className="btn soft" onClick={() => box.current?.showModal()}>Add a shift</button><dialog ref={box} className="drawer" aria-labelledby="add-shift"><h2 id="add-shift">Add a shift</h2><ShiftEditor key={n} start={blank({ date, siteId: choices.sites.length === 1 ? choices.sites[0].id : "" })} choices={choices} done={close} close={() => box.current?.close()} /></dialog></>;
}
/** Shows drafts to officers. Anything that has become unsafe since it was drafted stays behind, with the reason. */
export function Publish({ count, from, to, siteId, label }: { count: number; from: string; to: string; siteId?: string; label: string }) {
  const router = useRouter(), box = useRef<HTMLDialogElement>(null), [busy, setBusy] = useState(false), [reason, setReason] = useState(""), [bad, setBad] = useState<Extract<Reply, { ok: false }> | null>(null), [out, setOut] = useState<{ published: number; held: { id: string; when: string; why: string }[] } | null>(null);
  async function go() { setBusy(true); setBad(null); const r = await act<{ published: number; held: { id: string; when: string; why: string }[] }>("roster.publish", { from, to, siteId, reason }); setBusy(false); if (!r.ok) return setBad(r); setOut(r.data); router.refresh(); }
  if (!count && !out) return null;
  return <><button type="button" className="btn yellow" onClick={() => box.current?.showModal()}>Publish {count} draft{count === 1 ? "" : "s"}</button><dialog ref={box} aria-labelledby="publish" onClose={() => { setOut(null); setReason(""); }}><h2 id="publish">{out ? "Published" : `Publish the drafts for ${label}?`}</h2>
    {out ? <div className="stack"><p role="status">{out.published} {out.published === 1 ? "shift is" : "shifts are"} now visible to officers.</p>{out.held.length > 0 && <div className="note bad"><p><strong>{out.held.length} stayed as drafts because they are no longer safe.</strong></p><ul>{out.held.slice(0, 12).map((h) => <li key={h.id}><a href={`/office/shifts/${h.id}`}>{h.when}</a>. {h.why}</li>)}</ul></div>}<div><button type="button" className="btn" onClick={() => box.current?.close()}>Done</button></div></div>
      : <div className="stack"><p>Everyone with a shift is told once, however many they have. Officers can see open shifts and ask for them. Each shift is checked again first.</p>{bad?.code === "warnings" && <div className="note warnbox stack" role="alert"><p>{bad.error}</p><div className="field"><label htmlFor="pub-why">Why is it all right to go ahead?</label><input id="pub-why" className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></div></div>}{bad && bad.code !== "warnings" && <p className="note bad" role="alert">{bad.error}</p>}<div className="row"><button type="button" className="btn" disabled={busy} onClick={() => void go()}>{busy ? "Checking and publishing…" : "Publish"}</button><button type="button" className="btn quiet" onClick={() => box.current?.close()}>Cancel</button></div></div>}</dialog></>;
}
export const PrintButton = () => <button type="button" className="btn soft" onClick={() => window.print()}>Print</button>;
