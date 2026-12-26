"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { act, type Reply } from "@/lib/client";
import { guessKind } from "@/domain/roster";
import { Conflicts } from "./conflicts";
import { ShiftEditor, blank, type Cell, type Draft, type EditorChoices } from "./shift-editor";

const word = (s: Cell): [string, string] => s.status === "draft" ? ["draft", s.personId ? "Draft" : "Open draft"] : s.status === "missed" ? ["missed", s.personId ? "Not started" : "Not filled"] : s.status === "on" ? ["on", "On shift"] : ["finished", "approved", "paid"].includes(s.status) ? ["done", "Completed"] : s.status === "cancelled" ? ["off", "Cancelled"] : !s.personId ? ["open", s.wanted ? `Open, ${s.wanted} asked` : "Open"] : s.answer === "accepted" ? ["sure", "Confirmed"] : ["", "Not confirmed"];
export type GridDay = { date: string; label: string; long: string; today: boolean; outside?: boolean };
export type GridRow = { id: string; name: string; note?: string; /** Nothing planned in these dates. */ idle?: boolean };
/** One line under the rota: how many are on, and what is still uncovered, day by day. */
export type GridFoot = { label: string; cells: { text: string; tone?: "good" | "bad" | "" }[] };
type Opened = { draft: Draft; reply: Extract<Reply, { ok: false }> | null; cell?: Cell };

function Chip({ s, by, open, tab, picked }: { s: Cell; by: "person" | "site"; open: (s: Cell) => void; tab: number; /** Null unless shifts are being chosen. */ picked?: boolean | null }) {
  const [tone, says] = word(s), movable = ["draft", "scheduled"].includes(s.status);
  return <button type="button" tabIndex={tab} className={`slot ${tone} ${picked ? "picked" : ""}`} aria-pressed={picked ?? undefined} disabled={picked !== null && picked !== undefined && !movable} draggable={movable && (picked === null || picked === undefined)} onDragStart={(e) => { e.dataTransfer.setData("text/plain", s.id); e.dataTransfer.effectAllowed = "move"; }} onClick={() => open(s)}
    aria-label={`${s.person ?? "Open shift"}, ${s.site}, ${s.start} to ${s.end}. ${says}.${s.warnings ? " Has accepted warnings." : ""}${s.swap ? " Swap requested." : ""} ${picked === null || picked === undefined ? "Open to see or change it." : "Press to choose it."}`}>
    <strong>{s.start} to {s.end}</strong><span>{by === "person" ? s.site : s.person ?? "Open shift"}</span><small>{s.warnings > 0 && <b className="mark" aria-hidden>!</b>}{says}{s.overtime && ", overtime"}{s.swap && ", swap asked"}</small></button>;
}
/**
 * The rota as a table: people or sites down the side, days across. A shift can be dragged to another day or row. Everything dragging does can
 * also be done from the form that opens on a shift, so nobody needs a mouse. Arrow keys move between cells.
 */
export function RotaGrid({ days, rows: all, cells, by, choices, manage, foot = [] }: { days: GridDay[]; rows: GridRow[]; cells: Cell[]; by: "person" | "site"; choices: EditorChoices; manage: boolean; foot?: GridFoot[] }) {
  const router = useRouter(), box = useRef<HTMLDialogElement>(null), table = useRef<HTMLTableElement>(null), [opened, setOpened] = useState<Opened | null>(null), [at, setAt] = useState<[number, number]>([0, 0]), [over, setOver] = useState(""), [says, setSays] = useState("");
  const [find, setFind] = useState(""), [idle, setIdle] = useState(false), [picking, setPicking] = useState(false), [picked, setPicked] = useState<Set<string>>(new Set()), [day, setDay] = useState(Math.max(0, days.findIndex((d) => d.today)));
  const quiet = all.filter((r) => r.idle).length, rows = all.filter((r) => r.id === "" || ((idle || !r.idle || find) && r.name.toLowerCase().includes(find.trim().toLowerCase()))), movable = cells.filter((s) => ["draft", "scheduled"].includes(s.status)), chosen = movable.filter((s) => picked.has(s.id));
  const flip = (s: Cell) => setPicked((x) => { const y = new Set(x); if (!y.delete(s.id)) y.add(s.id); return y; }), stop = () => { setPicking(false); setPicked(new Set()); }, press = (s: Cell) => (picking ? flip(s) : show({ draft: s, reply: null, cell: s })), mark = (s: Cell) => (picking ? picked.has(s.id) : null);
  const fresh = (row: string, date: string) => show({ draft: blank({ date, ...(by === "site" ? { siteId: row } : { personId: row || null, siteId: choices.sites.length === 1 ? choices.sites[0].id : "" }) }), reply: null });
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
  const here = cells.filter((s) => s.date === days[day]?.date).sort((a, b) => Number(Boolean(a.personId)) - Number(Boolean(b.personId)) || a.start.localeCompare(b.start));
  return <><p className="sr" role="status">{says}</p>
    <div className="gridbar no-print"><input type="search" className="input" aria-label={`Find a ${by}`} placeholder={`Find a ${by}`} value={find} onChange={(e) => setFind(e.target.value)} />{by === "person" && quiet > 0 && <button type="button" className="btn quiet wideonly" aria-pressed={idle} onClick={() => setIdle(!idle)}>{idle ? "Hide people with no shifts" : `Show ${quiet} with no shifts`}</button>}
      {manage && movable.length > 0 && <button type="button" className="btn quiet" aria-pressed={picking} onClick={() => (picking ? stop() : setPicking(true))}>{picking ? "Stop choosing" : "Change several"}</button>}{picking && <button type="button" className="btn quiet" onClick={() => setPicked(new Set(movable.filter((s) => rows.some((r) => inRow(s, r.id))).map((s) => s.id)))}>Choose all {movable.length}</button>}</div>
    {picking && <BulkBar chosen={chosen} choices={choices} from={days[0].date} to={days.at(-1)!.date} done={stop} />}
    <div className="phonerota no-print"><div className="daystrip" role="group" aria-label="Day">{days.map((d, i) => { const n = cells.filter((s) => s.date === d.date).length, gap = cells.some((s) => s.date === d.date && !s.personId && ["draft", "scheduled"].includes(s.status)); return <button key={d.date} type="button" aria-pressed={i === day} className={d.today ? "today" : ""} onClick={() => setDay(i)} aria-label={`${d.long}, ${n} shifts${gap ? ", some open" : ""}`}><small>{d.label.split(" ")[0]}</small><b>{Number(d.date.slice(8))}</b><i className={gap ? "gap" : n ? "some" : ""} /></button>; })}</div>
      {foot.length > 0 && <p className="small daysum">{foot.map((f) => f.cells[day]?.text && <span key={f.label} className={f.cells[day].tone === "bad" ? "wrong" : ""}>{f.label}: {f.cells[day].text}</span>)}</p>}
      <ul>{here.filter((s) => `${s.person ?? ""} ${s.site}`.toLowerCase().includes(find.trim().toLowerCase())).map((s) => { const [tone, state] = word(s); return <li key={s.id}><button type="button" className={`slot ${tone} ${mark(s) ? "picked" : ""}`} aria-pressed={mark(s) ?? undefined} disabled={picking && !movable.includes(s)} onClick={() => press(s)}><strong>{s.person ?? "Open shift"}</strong><span>{s.start} to {s.end}, {s.site}</span><small>{state}{s.overtime && ", overtime"}</small></button></li>; })}</ul>
      {!here.length && <p className="muted">No shifts on {days[day]?.long}.</p>}{manage && !picking && <button type="button" className="btn soft" onClick={() => show({ draft: blank({ date: days[day].date, siteId: choices.sites.length === 1 ? choices.sites[0].id : "" }), reply: null })}>Add a shift on {days[day]?.label}</button>}</div>
    <div className="scroll widerota"><table ref={table} className="rota" onKeyDown={keys} aria-label={`Rota by ${by}. Use the arrow keys to move between days.`}><thead><tr><th scope="col">{by === "site" ? "Site" : "Person"}</th>{days.map((d) => <th key={d.date} scope="col" className={d.today ? "today" : ""} aria-current={d.today ? "date" : undefined}>{d.label}</th>)}</tr></thead>
      <tbody>{rows.map((row, r) => <tr key={row.id} className={row.id === "" ? "openrow" : ""}><th scope="row">{row.name}{row.note && <span className="small muted">{row.note}</span>}</th>{days.map((d, c) => { const here = cells.filter((s) => s.date === d.date && inRow(s, row.id)), tab = at[0] === r && at[1] === c ? 0 : -1, key = `${row.id}${d.date}`;
        return <td key={d.date} data-at={`${r}-${c}`} className={over === key ? "over" : ""} onFocus={() => setAt([r, c])} onDragOver={(e) => { if (manage) { e.preventDefault(); setOver(key); } }} onDragLeave={() => setOver("")} onDrop={(e) => void drop(e, row.id, d.date)}>
          {here.map((s) => <Chip key={s.id} s={s} by={by} tab={tab} picked={mark(s)} open={press} />)}
          {manage && !picking && <button type="button" tabIndex={tab} className="add" aria-label={`Add a shift for ${row.name || "nobody yet"}, ${d.long}`} onClick={() => fresh(row.id, d.date)}>+</button>}</td>; })}</tr>)}</tbody>{foot.length > 0 && <tfoot>{foot.map((f) => <tr key={f.label}><th scope="row">{f.label}</th>{f.cells.map((c, i) => <td key={i} className={c.tone}>{c.text}</td>)}</tr>)}</tfoot>}</table></div>
    <dialog ref={box} className="drawer" aria-labelledby="edit-shift" onClose={() => setOpened(null)}>{opened && <><div className="row between"><h2 id="edit-shift">{opened.cell ? `${opened.cell.person ?? "Open shift"}, ${opened.cell.site}` : "Add a shift"}</h2>{opened.cell && <a className="btn soft small" href={`/office/shifts/${opened.cell.id}`}>Cover, history and more</a>}</div>
      {!opened.cell || (manage && ["draft", "scheduled"].includes(opened.cell.status)) ? <ShiftEditor key={`${opened.draft.id}${opened.draft.date}${opened.draft.personId}`} start={opened.draft} first={opened.reply} choices={choices} done={close} close={close} />
        : <div className="stack"><p>{opened.cell.start} to {opened.cell.end}. {word(opened.cell)[1]}. This shift can no longer be changed here.</p><div><button type="button" className="btn quiet" onClick={close}>Close</button></div></div>}</>}</dialog></>;
}

type Setting = { personId?: string | null; start?: string; end?: string; breakMinutes?: number; role?: string; instructions?: string; overtime?: boolean; kind?: Cell["kind"] };
/** Changes, publishes or cancels the shifts that were chosen, together. */
function BulkBar({ chosen, choices, from, to, done }: { chosen: Cell[]; choices: EditorChoices; from: string; to: string; done: () => void }) {
  const router = useRouter(), box = useRef<HTMLDialogElement>(null), run = useRef(""), [mode, setMode] = useState<"change" | "publish" | "cancel">("change"), [v, setV] = useState<Record<string, string>>({}), [reason, setReason] = useState(""), [busy, setBusy] = useState(false), [bad, setBad] = useState<Extract<Reply, { ok: false }> | null>(null), [held, setHeld] = useState<{ id: string; when: string; why: string }[]>([]);
  const n = chosen.length, drafts = chosen.filter((s) => s.status === "draft"), team = choices.people.filter((x) => chosen.every((s) => x.every || x.siteIds.includes(s.siteId))), warned = bad?.code === "warnings", things = (k: number) => `${k} shift${k === 1 ? "" : "s"}`;
  const open = (m: typeof mode) => { run.current = crypto.randomUUID(); setMode(m); setBad(null); setReason(""); setHeld([]); if (m === "change") setV({}); box.current?.showModal(); }, set = (k: string, x: string) => { run.current = crypto.randomUUID(); setBad(null); setV((y) => ({ ...y, [k]: x })); };
  const wanted: Setting = { ...(v.who && { personId: v.who === "open" ? null : v.who }), ...(v.start && { start: v.start }), ...(v.end && { end: v.end }), ...(v.start && v.end && { kind: guessKind(v.start, v.end) }), ...(v.breakMinutes && { breakMinutes: Number(v.breakMinutes) }), ...(v.role && { role: v.role }), ...(v.instructions && { instructions: v.instructions }), ...(v.overtime && { overtime: v.overtime === "yes" }) };
  async function go() {
    setBusy(true); setBad(null);
    const r = mode === "change" ? await act("shift.bulk", { id: run.current, shifts: chosen.map((s) => ({ id: s.id, version: s.version })), set: wanted, reason }) : mode === "publish" ? await act<{ held: typeof held }>("roster.publish", { ids: drafts.map((s) => s.id), siteId: null, from, to, reason }) : await act("shift.cancel", { ids: chosen.map((s) => s.id), reason });
    setBusy(false);
    if (!r.ok) { if (r.code === "warnings") run.current = crypto.randomUUID(); return setBad(r); }
    router.refresh();
    if (mode === "publish" && (r.data as { held: typeof held }).held.length) return setHeld((r.data as { held: typeof held }).held);
    box.current?.close(); done();
  }
  return <><div className="bulkbar" role="region" aria-label="Chosen shifts"><strong role="status">{n ? `${things(n)} chosen` : "Press the shifts you want to change"}</strong>{n > 0 && <div className="row"><button type="button" className="btn yellow" onClick={() => open("change")}>Change</button>{drafts.length > 0 && <button type="button" className="btn onbar" onClick={() => open("publish")}>Publish {drafts.length}</button>}<button type="button" className="btn onbar" onClick={() => open("cancel")}>Cancel shifts</button></div>}</div>
    <dialog ref={box} aria-labelledby="bulk"><form className="form" onSubmit={(e) => { e.preventDefault(); void go(); }}><h2 id="bulk">{mode === "change" ? `Change ${things(n)}` : mode === "publish" ? `Publish ${things(drafts.length)}?` : `Cancel ${things(n)}?`}</h2>
      {held.length > 0 ? <><div className="note bad"><p><strong>{things(held.length)} stayed as drafts because they are no longer safe.</strong></p><ul>{held.map((h) => <li key={h.id}><a href={`/office/shifts/${h.id}`}>{h.when}</a>. {h.why}</li>)}</ul></div><div><button type="button" className="btn" onClick={() => { box.current?.close(); done(); }}>Done</button></div></> : <>
        {mode === "change" && <><p className="small muted">Fill in only what should change. Everything is checked first, and it is all or nothing.</p>
          <div className="field"><label htmlFor="b-who">Give them to</label><select id="b-who" className="input" value={v.who ?? ""} onChange={(e) => set("who", e.target.value)}><option value="">No change</option><option value="open">Nobody: make them open shifts</option>{team.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
          <div className="pair2"><div className="field"><label htmlFor="b-s">Starts</label><input id="b-s" type="time" className="input" value={v.start ?? ""} onChange={(e) => set("start", e.target.value)} /></div><div className="field"><label htmlFor="b-e">Ends</label><input id="b-e" type="time" className="input" value={v.end ?? ""} onChange={(e) => set("end", e.target.value)} /></div></div>
          <div className="pair2"><div className="field"><label htmlFor="b-b">Unpaid break (minutes)</label><input id="b-b" type="number" min={0} max={240} className="input" value={v.breakMinutes ?? ""} onChange={(e) => set("breakMinutes", e.target.value)} /></div><div className="field"><label htmlFor="b-o">Pay as overtime</label><select id="b-o" className="input" value={v.overtime ?? ""} onChange={(e) => set("overtime", e.target.value)}><option value="">No change</option><option value="yes">Yes</option><option value="no">No</option></select></div></div>
          <div className="field"><label htmlFor="b-r">Role</label><input id="b-r" className="input" list="b-rl" maxLength={80} value={v.role ?? ""} onChange={(e) => set("role", e.target.value)} /><datalist id="b-rl">{choices.roles.map((r) => <option key={r} value={r} />)}</datalist></div>
          <div className="field"><label htmlFor="b-n">Notes for the officer</label><input id="b-n" className="input" maxLength={2000} value={v.instructions ?? ""} onChange={(e) => set("instructions", e.target.value)} /></div></>}
        {mode === "publish" && <p>Each one is checked again, and everyone on them is told once.</p>}{mode === "cancel" && <p>Anyone already told about these shifts will see your reason.</p>}
        {bad?.conflicts?.length ? <Conflicts list={bad.conflicts} /> : null}{bad && <p className={`note ${warned ? "warnbox" : "bad"}`} role="alert">{bad.error}</p>}
        {(mode === "cancel" || warned || reason) && <div className="field"><label htmlFor="b-w">{mode === "cancel" ? "Why are they cancelled?" : "Why is it all right to go ahead?"}</label><input id="b-w" className="input" required value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /></div>}
        <div className="row"><button className="btn" disabled={busy || (mode === "change" && !Object.keys(wanted).length)}>{busy ? "Checking…" : mode === "change" ? (warned ? "Go ahead and change them" : "Change them") : mode === "publish" ? "Publish" : "Cancel these shifts"}</button><button type="button" className="btn quiet" onClick={() => box.current?.close()}>Close</button></div></>}</form></dialog></>;
}
/** Settles the rota, so that nothing changes by accident once everyone has been told. */
export function LockRota({ locks, to, label, sites, siteId, canOpen }: { locks: { id: string; name: string; day: string; text: string }[]; to: string; label: string; sites: { id: string; name: string }[]; siteId?: string; canOpen: boolean }) {
  const router = useRouter(), box = useRef<HTMLDialogElement>(null), [site, setSite] = useState(siteId ?? ""), [busy, setBusy] = useState(false), [bad, setBad] = useState<Extract<Reply, { ok: false }> | null>(null), here = siteId ? locks.filter((l) => l.id === siteId) : locks, settled = (siteId ? [siteId] : sites.map((s) => s.id)).every((id) => (locks.find((l) => l.id === id)?.day ?? "") >= to);
  async function save(id: string | null, day: string | null) { setBusy(true); setBad(null); const r = await act("roster.lock", { siteId: id, to: day }); setBusy(false); if (!r.ok) return setBad(r); box.current?.close(); router.refresh(); }
  return <>{here.length > 0 && <div className="note row between no-print"><span><strong>Locked:</strong> {here.map((l) => `${l.name} up to ${l.text}`).join("; ")}. You can still find cover for a locked shift.</span>{canOpen && <button type="button" className="btn quiet small" disabled={busy} onClick={() => void save(here.length === 1 ? here[0].id : null, null)}>Unlock</button>}</div>}
    {!settled && <><button type="button" className="btn soft" onClick={() => { setBad(null); box.current?.showModal(); }}>Lock</button><dialog ref={box} aria-labelledby="lock"><div className="form"><div><h2 id="lock">Lock the rota up to {label}?</h2><p>Shifts up to that day can no longer be added, moved or cancelled. Finding cover still works. Only an administrator can unlock it.</p></div><div className="field"><label htmlFor="lock-s">Site</label><select id="lock-s" className="input" value={site} onChange={(e) => setSite(e.target.value)}><option value="">All your sites</option>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>{bad && <p className="note bad" role="alert">{bad.error}</p>}<div className="row"><button type="button" className="btn" disabled={busy} onClick={() => void save(site || null, to)}>{busy ? "Locking…" : "Lock it"}</button><button type="button" className="btn quiet" onClick={() => box.current?.close()}>Cancel</button></div></div></dialog></>}</>;
}

/** A month at a glance. Each shift opens the same form as the week. */
export function RotaMonth({ days, cells, choices, manage, gaps = {} }: { days: GridDay[]; cells: Cell[]; choices: EditorChoices; manage: boolean; /** What is still uncovered, by day. */ gaps?: Record<string, string> }) {
  const box = useRef<HTMLDialogElement>(null), [opened, setOpened] = useState<Cell | null>(null), [all, setAll] = useState<string | null>(null);
  useEffect(() => { if (opened && !box.current?.open) box.current?.showModal(); }, [opened]);
  const close = () => { box.current?.close(); setOpened(null); };
  return <><div className="scroll"><div className="month" role="list" aria-label="Shifts this month">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <span key={d} className="dayname" aria-hidden>{d}</span>)}
    {days.map((d) => { const here = cells.filter((s) => s.date === d.date), shown = all === d.date ? here : here.slice(0, 4); return <div key={d.date} role="listitem" className={`${d.today ? "today" : ""} ${d.outside ? "outside" : ""}`} aria-label={`${d.long}, ${here.length} shifts`}><b>{Number(d.date.slice(8))}</b>{!d.outside && gaps[d.date] && <span className="gapnote">{gaps[d.date]}</span>}
      {shown.map((s) => { const [tone, says] = word(s); return <button key={s.id} type="button" className={`slot thin ${tone}`} onClick={() => setOpened(s)} aria-label={`${s.person ?? "Open shift"}, ${s.site}, ${s.start} to ${s.end}, ${says}`}>{s.start} {s.person ?? "Open"}</button>; })}
      {here.length > shown.length && <button type="button" className="link small" onClick={() => setAll(d.date)}>{here.length - shown.length} more</button>}</div>; })}</div></div>
    <dialog ref={box} className="drawer" aria-labelledby="edit-month" onClose={() => setOpened(null)}>{opened && <><div className="row between"><h2 id="edit-month">{opened.person ?? "Open shift"}, {opened.site}</h2><a className="btn soft small" href={`/office/shifts/${opened.id}`}>Cover, history and more</a></div>{manage && ["draft", "scheduled"].includes(opened.status) ? <ShiftEditor key={opened.id} start={opened} choices={choices} done={close} close={close} /> : <div className="stack"><p>{opened.start} to {opened.end}. {word(opened)[1]}.</p><div><button type="button" className="btn quiet" onClick={close}>Close</button></div></div>}</>}</dialog></>;
}
export function AddShift({ choices, date }: { choices: EditorChoices; date: string }) {
  const box = useRef<HTMLDialogElement>(null), [n, setN] = useState(0), close = () => { box.current?.close(); setN((x) => x + 1); };
  return <><button type="button" className="btn soft" onClick={() => box.current?.showModal()}>Add one shift</button><dialog ref={box} className="drawer" aria-labelledby="add-shift"><h2 id="add-shift">Add a shift</h2><ShiftEditor key={n} start={blank({ date, siteId: choices.sites.length === 1 ? choices.sites[0].id : "" })} choices={choices} done={close} close={() => box.current?.close()} /></dialog></>;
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
