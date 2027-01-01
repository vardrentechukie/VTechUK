"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { CalendarClock, GripVertical, MapPin } from "lucide-react";
import { act, type Reply } from "@/lib/client";
import { guessKind, paidMinutes, span } from "@/domain/roster";
import { Conflicts } from "./conflicts";
import { ShiftEditor, blank, covers, type Cell, type Draft, type EditorChoices } from "./shift-editor";

const word = (s: Cell): [string, string] => s.status === "draft" ? [s.personId ? "draft" : "draft gap", s.personId ? "Draft" : "Open draft"] : s.status === "missed" ? ["missed", s.personId ? "Not started" : "Not filled"] : s.status === "on" ? ["on", "On shift"] : ["finished", "approved", "paid"].includes(s.status) ? ["done", "Completed"] : s.status === "cancelled" ? ["off", "Cancelled"] : !s.personId ? ["open", s.wanted ? `Open, ${s.wanted} asked` : "Open"] : s.answer === "accepted" ? ["sure", "Confirmed"] : ["", "Not confirmed"];
/** Saturday or Sunday, for the hatched columns. */
const weekend = (date: string) => [0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay());
export type GridDay = { date: string; label: string; long: string; today: boolean; outside?: boolean };
export type GridRow = {
  id: string; name: string; note?: string; /** Nothing planned in these dates. */ idle?: boolean;
  /** By site: the site this row belongs to, and the hours every shift on this line has. */ site?: string; line?: { start: string; end: string };
  /** The site's own row, above its lines: what is open or short each day. */ head?: { text: string; tone?: "good" | "bad" | "" }[];
};
/** One line under the rota: how many are on, and what is still uncovered, day by day. */
export type GridFoot = { label: string; cells: { text: string; tone?: "good" | "bad" | "" }[] };
type Opened = { draft: Draft; reply: Extract<Reply, { ok: false }> | null; cell?: Cell };

type Fit = { level: "good" | "warn" | "stop" | "cond"; why: string };
/** Something being dragged, or picked up from the tray with a press so that nobody needs a mouse to do the same. */
type Carry = { kind: "shift" | "person" | "site" | "type"; id: string; name: string; held?: boolean };
type Ask = { title: string; text: string; ways: { label: string; go: () => void }[] };

function Chip({ s, by, open, tab, picked, fit, lift, end, target }: { s: Cell; by: "person" | "site"; open: (s: Cell) => void; tab: number; /** Null unless shifts are being chosen. */ picked?: boolean | null; fit?: Fit; lift: (e: DragEvent, c: Carry) => void; end: () => void; target: boolean }) {
  const [tone, says] = word(s), movable = ["draft", "scheduled"].includes(s.status), free = picked === null || picked === undefined;
  return <button type="button" tabIndex={tab} data-shift={s.id} title={fit?.why || undefined} className={`slot ${tone} ${picked ? "picked" : ""} ${fit ? `fit-${fit.level}` : ""} ${target ? "target" : ""}`} aria-pressed={picked ?? undefined} disabled={!free && !movable} draggable={movable && free} onDragStart={(e) => lift(e, { kind: "shift", id: s.id, name: s.person ?? "Open shift" })} onDragEnd={end} onClick={() => open(s)}
    aria-label={`${s.person ?? "Open shift"}, ${s.site}, ${s.start} to ${s.end}. ${says}.${s.warnings ? " Has accepted warnings." : ""}${s.swap ? " Swap requested." : ""}${fit ? ` ${fit.level === "good" ? "They can work this." : fit.why}` : ""} ${free ? "Open to see or change it." : "Press to choose it."}`}>
    <strong>{s.start} to {s.end}</strong><span>{by === "person" ? s.site : s.person ?? "Open shift"}</span><small>{s.warnings > 0 && <b className="mark" aria-hidden>!</b>}{says}{s.overtime && ", overtime"}{s.swap && ", swap asked"}</small></button>;
}
/**
 * The rota as a table: people or sites down the side, days across. On a desktop, shifts, people, sites and saved shifts can all be dragged.
 * Everything dragging does can also be done by pressing something in the tray and then a place on the rota, or from the form that opens on a
 * shift. Arrow keys move between cells. Anything new arrives as a draft, and nothing published moves without asking first.
 */
export function RotaGrid({ days, rows: all, cells, by, choices, manage, foot = [] }: { days: GridDay[]; rows: GridRow[]; cells: Cell[]; by: "person" | "site"; choices: EditorChoices; manage: boolean; foot?: GridFoot[] }) {
  const router = useRouter(), box = useRef<HTMLDialogElement>(null), asker = useRef<HTMLDialogElement>(null), table = useRef<HTMLTableElement>(null), [opened, setOpened] = useState<Opened | null>(null), [at, setAt] = useState<[number, number]>([0, 0]), [over, setOver] = useState("");
  const [find, setFind] = useState(""), [idle, setIdle] = useState(false), [picking, setPicking] = useState(false), [picked, setPicked] = useState<Set<string>>(new Set()), [day, setDay] = useState(Math.max(0, days.findIndex((d) => d.today)));
  const [carry, setCarry] = useState<Carry | null>(null), [fits, setFits] = useState<Record<string, Fit>>({}), [ask, setAsk] = useState<Ask | null>(null), [said, setSaid] = useState<{ text: string; undo?: () => void; busy?: boolean } | null>(null), [tray, setTray] = useState(true);
  const inRow = (s: Cell, r: GridRow) => (by === "site" ? !r.head && s.siteId === r.site && (!r.line || (s.start === r.line.start && s.end === r.line.end)) : r.id === "" ? !s.personId : s.personId === r.id);
  const quiet = all.filter((r) => r.idle).length, rows = all.filter((r) => r.id === "" || ((idle || !r.idle || find || carry?.kind === "shift") && r.name.toLowerCase().includes(find.trim().toLowerCase()))), movable = cells.filter((s) => ["draft", "scheduled"].includes(s.status)), chosen = movable.filter((s) => picked.has(s.id));
  const show = (x: Opened) => setOpened(x), close = () => { box.current?.close(); setOpened(null); }, put = () => { setCarry(null); setFits({}); setOver(""); };
  const flip = (s: Cell) => setPicked((x) => { const y = new Set(x); if (!y.delete(s.id)) y.add(s.id); return y; }), stop = () => { setPicking(false); setPicked(new Set()); }, mark = (s: Cell) => (picking ? picked.has(s.id) : null), dated = (d: string) => days.find((x) => x.date === d)?.long ?? d;
  useEffect(() => { if (opened && !box.current?.open) box.current?.showModal(); }, [opened]);
  useEffect(() => { if (ask && !asker.current?.open) asker.current?.showModal(); }, [ask]);
  useEffect(() => { if (!said || said.busy) return; const t = setTimeout(() => setSaid(null), 9000); return () => clearTimeout(t); }, [said]);
  useEffect(() => { if (!carry?.held) return; const off = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") put(); }; addEventListener("keydown", off); return () => removeEventListener("keydown", off); }, [carry]);
  // Who can work what is asked for the moment something is lifted, and shown as a colour, a sign and words.
  const kind = carry?.kind, id = carry?.id, first = days[0].date, end = days.at(-1)!.date;
  useEffect(() => { if (!id || (kind !== "person" && kind !== "shift")) return; let live = true; void act<{ fits: Record<string, Fit> }>("roster.fits", { ...(kind === "person" ? { personId: id } : { shiftId: id }), from: first, to: end }).then((r) => { if (live && r.ok) setFits(r.data.fits); }); return () => { live = false; }; }, [kind, id, first, end]);

  const lift = (e: DragEvent, c: Carry) => { e.dataTransfer.setData("text/plain", c.id); e.dataTransfer.effectAllowed = "copyMove"; setFits({}); setSaid(null); /* Changing the page in the same moment makes Chrome drop the drag. */ setTimeout(() => setCarry(c), 0); };
  /** Sends a change to one shift. A refusal opens the form with every reason, already filled in with what was tried. */
  async function move(s: Cell, to: Partial<Draft>, what: string) {
    setSaid({ text: "Checking…", busy: true });
    const r = await act<{ version: number }>("shift.change", { id: s.id, version: s.version, ...to });
    if (!r.ok) { setSaid(null); return show({ draft: { ...s, ...to }, reply: r, cell: s }); }
    const back: Partial<Draft> = Object.fromEntries(Object.keys(to).map((k) => [k, s[k as keyof Cell]]));
    // Only a draft can be undone quietly. Once people have been told, putting it back is another change they hear about.
    setSaid({ text: what, undo: s.status === "draft" ? () => void move({ ...s, ...to, version: r.data.version } as Cell, back, "Put back") : undefined }); router.refresh();
  }
  async function add(x: Partial<Draft>, what: string) {
    if (!x.siteId) return show({ draft: blank(x), reply: null });
    setSaid({ text: "Checking…", busy: true });
    const draft = blank(x), r = await act<{ id: string }>("shift.create", { ...draft, headcount: 1, draft: true });
    if (!r.ok) { setSaid(null); return show({ draft, reply: r }); }
    setSaid({ text: `${what} Nobody is told until you publish it.`, undo: async () => { await act("shift.cancel", { ids: [r.data.id], reason: "Undone while planning" }); setSaid({ text: "Taken off again" }); router.refresh(); } }); router.refresh();
  }
  /** Asks first when someone has already been told about the shift. */
  const settle = (s: Cell, to: Partial<Draft>, title: string, what: string) => { const next = to.personId !== undefined ? choices.people.find((x) => x.id === to.personId)?.name ?? null : s.person, told = [...new Set([s.person, next])].filter(Boolean); if (s.status === "draft" || !told.length) return void move(s, to, what); setAsk({ title, text: `This shift is published, so ${told.join(" and ")} will be told straight away.`, ways: [{ label: "Go ahead", go: () => void move(s, to, `${what} ${told.join(" and ")} ${told.length > 1 ? "have" : "has"} been told.`) }] }); };
  async function trade(a: Cell, b: Cell) {
    setSaid({ text: "Checking…", busy: true });
    const r = await act("shift.exchange", { a: { id: a.id, version: a.version }, b: { id: b.id, version: b.version } });
    if (r.ok) { setSaid({ text: `${a.person} and ${b.person} have swapped.` }); return router.refresh(); }
    setSaid(null); setAsk({ title: "They cannot swap from here", text: `${r.error}${r.code === "warnings" ? " Open one of the shifts to give a reason and change it there." : ""}`, ways: [] });
  }
  /** Everything that can happen when something is let go over a day, or over a shift. */
  function place(c: Carry, row: GridRow, date: string, on: Cell | null, copy = false) {
    put();
    const here: Partial<Draft> = { date, ...(by === "site" ? { siteId: row.site ?? row.id } : { personId: row.id || null }), ...(row.line ?? {}) }, open = on && movable.includes(on) ? on : null, day = dated(date);
    if (c.kind === "person") {
      if (open) return open.personId === c.id ? undefined : settle(open, { personId: c.id }, open.person ? `Give ${open.person}'s shift to ${c.name}?` : `Give this shift to ${c.name}?`, `${c.name} is on ${day}, ${open.start} to ${open.end}.`);
      return show({ draft: blank({ ...here, personId: c.id }), reply: null });
    }
    if (c.kind === "site") { const hers = choices.people.find((x) => x.id === row.id); return show({ draft: blank({ ...here, siteId: !hers || covers(hers, c.id) ? c.id : "" }), reply: null }); }
    if (c.kind === "type") {
      const t = choices.templates.find((x) => x.id === c.id); if (!t) return;
      const hers = by === "person" ? choices.people.find((x) => x.id === row.id) : null, own = hers ? choices.sites.filter((s) => covers(hers, s.id)) : choices.sites;
      return void add({ start: t.start, end: t.end, breakMinutes: t.breakMinutes, kind: t.kind, role: t.role, qualifications: t.qualifications, instructions: t.instructions, date, personId: by === "person" ? row.id || null : null, siteId: by === "site" ? row.site ?? row.id : t.siteId ?? (own.length === 1 ? own[0].id : "") }, `${t.name} added on ${day}.`);
    }
    const s = cells.find((x) => x.id === c.id); if (!s) return;
    const to = Object.fromEntries(Object.entries(here).filter(([k, v]) => s[k as keyof Cell] !== v)) as Partial<Draft>;
    if (copy) return void add({ ...s, id: undefined, version: undefined, ...here } as Partial<Draft>, `Copied to ${day}.`);
    const shifted = () => { if (Object.keys(to).length) settle(s, to, `Move this shift to ${day}?`, `Moved to ${day}.`); };
    if (open && open.id !== s.id && open.personId && s.personId && open.personId !== s.personId && s.date >= first) return setAsk({ title: `${s.person} and ${open.person}`, text: `${s.person} has ${dated(s.date)}, ${s.start} to ${s.end}. ${open.person} has ${dated(open.date)}, ${open.start} to ${open.end}.${[s, open].some((x) => x.status !== "draft") ? " Anyone whose shift is published will be told." : ""}`, ways: [{ label: "Swap them", go: () => void trade(s, open) }, ...(Object.keys(to).length ? [{ label: "Only move the first one", go: shifted }] : [])] });
    shifted();
  }
  const dropOn = (e: DragEvent, row: GridRow, date: string) => { e.preventDefault(); if (!carry || !manage) return; const on = (e.target as HTMLElement).closest<HTMLElement>("[data-shift]")?.dataset.shift; place(carry, row, date, cells.find((x) => x.id === on) ?? null, (e.altKey || e.ctrlKey) && carry.kind === "shift"); };
  const press = (s: Cell, row?: GridRow) => (picking ? flip(s) : carry?.held && row ? place(carry, row, s.date, s) : show({ draft: s, reply: null, cell: s }));
  const fresh = (row: GridRow, date: string) => (carry?.held ? place(carry, row, date, null) : show({ draft: blank({ date, ...(by === "site" ? { siteId: row.site ?? row.id, ...(row.line ?? {}) } : { personId: row.id || null, siteId: choices.sites.length === 1 ? choices.sites[0].id : "" }) }), reply: null }));
  function keys(e: KeyboardEvent) {
    const step = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
    if (!step) return;
    e.preventDefault();
    const r = Math.max(0, Math.min(rows.length - 1, at[0] + step[0])), c = Math.max(0, Math.min(days.length - 1, at[1] + step[1]));
    setAt([r, c]); table.current?.querySelector<HTMLElement>(`[data-at="${r}-${c}"] button`)?.focus();
  }
  const here = cells.filter((s) => s.date === days[day]?.date).sort((a, b) => Number(Boolean(a.personId)) - Number(Boolean(b.personId)) || a.start.localeCompare(b.start)), lifted = carry?.kind === "shift" ? cells.find((s) => s.id === carry.id) : null;
  return <><p className="sr" role="status">{said?.text}</p>
    <div className="gridbar no-print"><input type="search" className="input" aria-label={`Find a ${by}`} placeholder={`Find a ${by}`} value={find} onChange={(e) => setFind(e.target.value)} />{by === "person" && quiet > 0 && <button type="button" className="btn quiet wideonly" aria-pressed={idle} onClick={() => setIdle(!idle)}>{idle ? "Hide people with no shifts" : `Show ${quiet} with no shifts`}</button>}
      {manage && movable.length > 0 && <button type="button" className="btn quiet" aria-pressed={picking} onClick={() => { put(); if (picking) stop(); else setPicking(true); }}>{picking ? "Stop choosing" : "Change several"}</button>}{picking && <button type="button" className="btn quiet" onClick={() => setPicked(new Set(movable.filter((s) => rows.some((r) => inRow(s, r))).map((s) => s.id)))}>Choose all {movable.length}</button>}
      {manage && !picking && <button type="button" className="btn quiet deskonly" aria-expanded={tray} onClick={() => setTray(!tray)}>{tray ? "Hide the tray" : by === "site" ? "Show people to drag" : "Show sites to drag"}</button>}</div>
    {picking && <BulkBar chosen={chosen} choices={choices} from={days[0].date} to={days.at(-1)!.date} done={stop} />}
    {carry?.held && <p className="holding no-print"><strong>{carry.name}</strong> picked up. Press a {carry.kind === "person" ? "shift to give it to them, or a day to add one" : "day to add a shift"}.<button type="button" className="btn small" onClick={put}>Put back</button></p>}
    <div className="phonerota no-print"><div className="daystrip" role="group" aria-label="Day">{days.map((d, i) => { const n = cells.filter((s) => s.date === d.date).length, gap = cells.some((s) => s.date === d.date && !s.personId && ["draft", "scheduled"].includes(s.status)); return <button key={d.date} type="button" aria-pressed={i === day} className={d.today ? "today" : ""} onClick={() => setDay(i)} aria-label={`${d.long}, ${n} shifts${gap ? ", some open" : ""}`}><small>{d.label.split(" ")[0]}</small><b>{Number(d.date.slice(8))}</b><i className={gap ? "gap" : n ? "some" : ""} /></button>; })}</div>
      {foot.length > 0 && <p className="small daysum">{foot.map((f) => f.cells[day]?.text && <span key={f.label} className={f.cells[day].tone === "bad" ? "wrong" : ""}>{f.label}: {f.cells[day].text}</span>)}</p>}
      <ul>{here.filter((s) => `${s.person ?? ""} ${s.site}`.toLowerCase().includes(find.trim().toLowerCase())).map((s) => { const [tone, state] = word(s); return <li key={s.id}><button type="button" className={`slot ${tone} ${mark(s) ? "picked" : ""}`} aria-pressed={mark(s) ?? undefined} disabled={picking && !movable.includes(s)} onClick={() => press(s)}><strong>{s.person ?? "Open shift"}</strong><span>{s.start} to {s.end}, {s.site}</span><small>{state}{s.overtime && ", overtime"}</small></button></li>; })}</ul>
      {!here.length && <p className="muted">No shifts on {days[day]?.long}.</p>}{manage && !picking && <button type="button" className="btn soft" onClick={() => show({ draft: blank({ date: days[day].date, siteId: choices.sites.length === 1 ? choices.sites[0].id : "" }), reply: null })}>Add a shift on {days[day]?.label}</button>}</div>
    <div className={`board ${tray && manage && !picking ? "with" : ""}`}><div className="scroll widerota"><table ref={table} className={`rota ${carry ? "lifting" : ""}`} onKeyDown={keys} aria-label={`Rota by ${by}. Use the arrow keys to move between days.`}><thead><tr><th scope="col">{by === "site" ? "Site and hours" : "Person"}</th>{days.map((d) => <th key={d.date} scope="col" className={`${d.today ? "today" : ""} ${weekend(d.date) ? "we" : ""}`} aria-current={d.today ? "date" : undefined}>{d.label}</th>)}</tr></thead>
      <tbody>{rows.map((row, r) => <tr key={row.id} className={row.id === "" ? "openrow" : row.head ? "sitehead" : row.line ? "line" : ""}><th scope="row">{row.head ? <a href={`?by=site&site=${row.site}&week=${first}`}>{row.name}</a> : row.name}{row.note && <span className="small muted">{row.note}</span>}</th>{days.map((d, c) => { const here = cells.filter((s) => s.date === d.date && inRow(s, row)), tab = at[0] === r && at[1] === c ? 0 : -1, key = `${row.id}${d.date}`, fit = lifted && by === "person" && row.id && lifted.date === d.date && lifted.personId !== row.id ? fits[row.id] : undefined;
        return <td key={d.date} data-at={`${r}-${c}`} title={fit?.why || undefined} className={`${over === key ? "over" : ""} ${fit ? `fit-${fit.level}` : ""} ${d.today ? "today" : ""} ${weekend(d.date) ? "we" : ""}`} onFocus={() => setAt([r, c])} onDragOver={(e) => { if (manage && carry) { e.preventDefault(); e.dataTransfer.dropEffect = carry.kind === "shift" && !(e.altKey || e.ctrlKey) ? "move" : "copy"; if (over !== key) setOver(key); } }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(""); }} onDrop={(e) => dropOn(e, row, d.date)}>
          {row.head?.[c]?.text && <span className={`headnote ${row.head[c].tone ?? ""}`}>{row.head[c].text}</span>}
          {here.map((s) => <Chip key={s.id} s={s} by={by} tab={tab} picked={mark(s)} open={(x) => press(x, row)} lift={lift} end={put} fit={carry?.kind === "person" ? fits[s.id] : undefined} target={Boolean(carry) && carry!.id !== s.id && movable.includes(s) && (carry!.kind === "person" || carry!.kind === "shift")} />)}
          {manage && !picking && <button type="button" tabIndex={tab} className="add" aria-label={carry?.held ? `Put ${carry.name} here: ${row.name || "open shift"}, ${d.long}` : `Add a shift ${by === "site" ? "at" : "for"} ${row.name || "nobody yet"}, ${d.long}`} onClick={() => fresh(row, d.date)}>+</button>}</td>; })}</tr>)}</tbody>{foot.length > 0 && <tfoot>{foot.map((f) => <tr key={f.label}><th scope="row">{f.label}</th>{f.cells.map((c, i) => <td key={i} className={c.tone}>{c.text}</td>)}</tr>)}</tfoot>}</table></div>
      {tray && manage && !picking && <Tray by={by} choices={choices} cells={cells} carry={carry} fits={lifted ? fits : {}} lift={lift} end={put} hold={(c) => { setFits({}); setSaid(null); setCarry(carry?.held && carry.id === c.id ? null : { ...c, held: true }); }} give={(c) => { const s = lifted; put(); if (s && s.personId !== c.id) settle(s, { personId: c.id }, `Give this shift to ${c.name}?`, `${c.name} is on ${dated(s.date)}, ${s.start} to ${s.end}.`); }} />}</div>
    {said && <div className="toast no-print"><span>{said.text}</span>{said.undo && <button type="button" className="btn yellow small" onClick={said.undo}>Undo</button>}{!said.busy && <button type="button" className="link" onClick={() => setSaid(null)}>Close</button>}</div>}
    <dialog ref={asker} aria-labelledby="ask-t" onClose={() => setAsk(null)}>{ask && <div className="form"><div><h2 id="ask-t">{ask.title}</h2><p>{ask.text}</p></div><div className="row">{ask.ways.map((w, i) => <button key={w.label} type="button" className={`btn ${i ? "quiet" : ""}`} onClick={() => { asker.current?.close(); w.go(); }}>{w.label}</button>)}<button type="button" className="btn quiet" onClick={() => asker.current?.close()}>{ask.ways.length ? "Leave it" : "Close"}</button></div></div>}</dialog>
    <dialog ref={box} className="drawer" aria-labelledby="edit-shift" onClose={() => setOpened(null)}>{opened && <><div className="row between"><h2 id="edit-shift">{opened.cell ? `${opened.cell.person ?? "Open shift"}, ${opened.cell.site}` : "Add a shift"}</h2>{opened.cell && <a className="btn soft small" href={`/office/shifts/${opened.cell.id}`}>Cover, history and more</a>}</div>
      {!opened.cell || (manage && ["draft", "scheduled"].includes(opened.cell.status)) ? <ShiftEditor key={`${opened.draft.id}${opened.draft.date}${opened.draft.personId}`} start={opened.draft} first={opened.reply} choices={choices} done={close} close={close} />
        : <div className="stack"><p>{opened.cell.start} to {opened.cell.end}. {word(opened.cell)[1]}. This shift can no longer be changed here.</p><div><button type="button" className="btn quiet" onClick={close}>Close</button></div></div>}</>}</dialog></>;
}

/** What can be dragged onto the rota: people when it is shown by site, sites when it is shown by person, and saved shifts in both. */
function Tray({ by, choices, cells, carry, fits, lift, end, hold, give }: { by: "person" | "site"; choices: EditorChoices; cells: Cell[]; carry: Carry | null; /** While a shift is lifted: who could take it. */ fits: Record<string, Fit>; lift: (e: DragEvent, c: Carry) => void; end: () => void; hold: (c: Carry) => void; give: (c: Carry) => void }) {
  const [types, setTypes] = useState(false), [find, setFind] = useState(""), [over, setOver] = useState(""), shift = carry?.kind === "shift", rank = { good: 0, cond: 1, warn: 2, stop: 3 }, main = by === "site" ? "People" : "Sites";
  const hours = (id: string) => Math.round(cells.filter((s) => s.personId === id && s.status !== "cancelled").reduce((n, s) => n + paidMinutes({ ...span(s.date, s.start, s.end), breakMinutes: s.breakMinutes }), 0) / 6) / 10;
  const items: { c: Carry; note: string; fit?: Fit }[] = types ? choices.templates.map((t) => ({ c: { kind: "type", id: t.id, name: t.name }, note: `${t.start} to ${t.end}` })) : by === "site" ? choices.people.map((x) => ({ c: { kind: "person" as const, id: x.id, name: x.name }, note: `${hours(x.id)} hours this week${x.team ? `, ${x.team}` : ""}`, fit: shift ? fits[x.id] : undefined })).sort((a, b) => (a.fit ? rank[a.fit.level] : 0) - (b.fit ? rank[b.fit.level] : 0)) : choices.sites.map((s) => ({ c: { kind: "site", id: s.id, name: s.name }, note: `${cells.filter((x) => x.siteId === s.id && !x.personId && ["draft", "scheduled"].includes(x.status)).length} open` }));
  const seen = items.filter((i) => i.c.name.toLowerCase().includes(find.trim().toLowerCase())), Icon = types ? CalendarClock : by === "site" ? GripVertical : MapPin;
  return <aside className="tray no-print" aria-label="Things to drag onto the rota"><div className="traytabs" role="group" aria-label="What to drag"><button type="button" aria-pressed={!types} onClick={() => setTypes(false)}>{main}</button><button type="button" aria-pressed={types} onClick={() => setTypes(true)}>Saved shifts</button></div>
    <p className="small muted">{types ? "Drag one onto a day. It is added as a draft." : by === "site" ? (shift ? "Drop the shift on someone to give it to them." : "Drag someone onto a shift, or onto a day to add one.") : "Drag a site onto someone's day."}</p>
    {items.length > 8 && <input type="search" className="input" aria-label={`Find in ${types ? "saved shifts" : main.toLowerCase()}`} placeholder="Find" value={find} onChange={(e) => setFind(e.target.value)} />}
    <ul>{seen.map(({ c, note, fit }) => <li key={c.id}><button type="button" draggable title={fit?.why || undefined} className={`${carry?.id === c.id ? "up" : ""} ${fit ? `fit-${fit.level}` : ""} ${over === c.id ? "over" : ""}`} aria-pressed={Boolean(carry?.held && carry.id === c.id)} onClick={() => hold(c)} onDragStart={(e) => lift(e, c)} onDragEnd={end}
      onDragOver={(e) => { if (shift && c.kind === "person") { e.preventDefault(); setOver(c.id); } }} onDragLeave={() => setOver("")} onDrop={(e) => { e.preventDefault(); setOver(""); if (shift && c.kind === "person") give(c); }}><Icon aria-hidden /><span><strong>{c.name}</strong><small>{fit && fit.level !== "good" ? fit.why : note}</small></span></button></li>)}</ul>
    {!seen.length && <p className="small muted">{types && !choices.templates.length ? <>No saved shifts yet. <a href="/office/shifts/setup">Make one</a></> : "Nothing matches."}</p>}</aside>;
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
