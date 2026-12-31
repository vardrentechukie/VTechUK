"use client";
import { Siren } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { discard, flush, queueAction, queueFile, retry, waiting, type Entry } from "@/lib/outbox";
import { mimeOf } from "@/lib/client";
import { readTag } from "@/domain/patrol";
import { spanText, timeText } from "@/domain/time";
import { grading, statementDeclaration } from "@/domain/grading";
import { Scanner } from "./scanner";

export const say = (r: Awaited<ReturnType<typeof flush>>, id: string) => {
  const own = r.sent.get(id);
  if (own?.ok) return { state: "sent" as const, reference: String(own.data.reference ?? "") };
  if (own) return { state: "refused" as const, why: own.error };
  return { state: "kept" as const, why: r.stopped === "signed-out" ? "Sign in again to send it." : "It will send by itself when you have signal." };
};

/** Connection and outbox, always in the header. Sends what is waiting when the phone comes back online, and every 20 seconds until it succeeds. */
export function Signal({ person, pages }: { person: string; pages: string[] }) {
  const router = useRouter();
  const [online, setOnline] = useState(true);
  const [list, setList] = useState<Entry[]>([]);
  const [out, setOut] = useState(false);
  const box = useRef<HTMLDialogElement>(null);
  const load = useCallback(() => waiting(person).then(setList, () => undefined), [person]);
  const send = useCallback(async () => {
    const before = (await waiting(person).catch(() => [])).filter((e) => !e.problem).length;
    if (!before) return;
    const r = await flush(person);
    setOnline(r.stopped !== "offline"); setOut(r.stopped === "signed-out");
    await load();
    if (r.sent.size) router.refresh();
  }, [person, load, router]);
  useEffect(() => {
    const up = () => { setOnline(true); void send(); }, down = () => setOnline(false);
    const first = setTimeout(() => { setOnline(navigator.onLine); void load(); void send(); }, 0);
    window.addEventListener("online", up); window.addEventListener("offline", down); window.addEventListener("vardren-outbox", load);
    const again = setInterval(send, 20_000);
    navigator.serviceWorker?.register("/sw.js").then(() => navigator.serviceWorker.ready).then((r) => r.active?.postMessage({ keep: pages })).catch(() => undefined);
    return () => { clearTimeout(first); clearInterval(again); window.removeEventListener("online", up); window.removeEventListener("offline", down); window.removeEventListener("vardren-outbox", load); };
  }, [send, load, pages]);
  const stuck = list.filter((e) => e.problem).length;
  const text = stuck ? `${stuck} need${stuck === 1 ? "s" : ""} attention` : out ? "Sign in to send" : list.length ? `${list.length} waiting to send` : online ? "Online" : "No signal";
  return <><button type="button" className={`signal ${stuck || (!online && !list.length) ? "off" : list.length || out ? "wait" : ""}`} onClick={() => box.current?.showModal()} aria-live="polite">{text}</button>
    <dialog ref={box} aria-label="Waiting to send"><div className="stack"><h2>{list.length ? "Saved on this phone" : online ? "Everything has been sent" : "No signal"}</h2>
      <p>{list.length ? "These are safe here and send in order. The control room cannot see them until they have gone." : online ? "Nothing is waiting." : "You can keep working. What you write is saved here and sent when you have signal."}</p>
      <ul className="stack">{list.map((e) => <li key={e.key} className={`note ${e.problem ? "bad" : ""}`}><strong>{e.label}</strong><div className="small">{timeText(e.at)}{e.problem && ` · Not accepted: ${e.problem}`}</div>
        {e.problem && <>{!!e.action?.input.body && <p className="pre small" style={{ marginTop: 6 }}>{String(e.action.input.body)}</p>}<div className="row" style={{ marginTop: 8 }}><button className="btn small" onClick={() => retry(e).then(send)}>Try again</button><button className="btn quiet small" onClick={() => discard(e.key!)}>Delete from phone</button></div></>}</li>)}</ul>
      <div className="row">{list.length > stuck && <button className="btn" onClick={send}>Send now</button>}{out && <a className="btn" href="/login?next=/field">Sign in</a>}<button className="btn quiet" onClick={() => box.current?.close()}>Close</button></div></div></dialog></>;
}

type Site = { id: string; name: string };
type Outcome = ReturnType<typeof say> | null;
/** Writes a record on the phone, with photos and files, then sends it if it can. The draft survives closing the app. */
export function EntryForm({ person, type, sites, hint, critical, files: takesFiles, here, about }: { /** The record this is about, so that the two are linked. */ about?: string; here: string; person: string; type: string; sites: Site[]; hint: string; critical: boolean; files: boolean }) {
  const store = `vardren.draft.${person}.${type}`;
  const blank = { siteId: here || (sites.length === 1 ? sites[0].id : ""), title: "", body: "", priority: "normal", source: "", information: "", handling: "", sign: false, signed: "" };
  const [v, setV] = useState(blank);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [end, setEnd] = useState<Outcome>(null);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => { const t = setTimeout(() => { try { const kept = localStorage.getItem(store); if (kept) setV((now) => ({ ...now, ...JSON.parse(kept) })); } catch { /* no saved draft */ } }, 0); return () => clearTimeout(t); }, [store]);
  const set = (patch: Partial<typeof v>) => setV((old) => { const next = { ...old, ...patch }; try { localStorage.setItem(store, JSON.stringify(next)); } catch { /* storage is full: the form still works */ } return next; });
  async function send(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    const id = crypto.randomUUID();
    await queueAction(person, v.title, "record.create", { id, type, ...(about && { aboutId: about }), title: v.title, body: v.body, priority: v.priority, ...(type === "intelligence" && { grading: { source: v.source, information: v.information, handling: v.handling } }), ...(type === "statement" && v.sign && { declaration: { agree: true, name: v.signed } }), siteId: v.siteId && v.siteId !== "none" ? v.siteId : null, occurredAt: new Date().toISOString() });
    for (const f of files) await queueFile(person, id, f, mimeOf(f));
    localStorage.removeItem(store);
    const result = say(await flush(person), id);
    setBusy(false); setEnd(result); setV(blank); setFiles([]);
    document.getElementById("page")?.scrollTo({ top: 0 });
  }
  if (end) return <div className={`next ${end.state === "refused" ? "alarm" : ""}`} role="status"><h2>{end.state === "sent" ? "Sent" : end.state === "kept" ? "Saved on this phone" : "Not accepted"}</h2><p>{end.state === "sent" ? <>Your reference is <span className="mono strong">{end.reference}</span>.</> : end.why}{end.state === "refused" && " What you wrote is kept. Tap the status at the top of the screen."}</p><a className="btn" href="/field">Done</a><button className="btn quiet" onClick={() => setEnd(null)}>Write another</button></div>;
  return <form className="form" onSubmit={send}>
    <p className="muted">{hint}</p>{about && <p className="note">This will be linked to the incident you reported.</p>}
    {sites.length !== 1 && <div className="field"><label htmlFor="site">Site</label><select id="site" className="input" required value={v.siteId} onChange={(e) => set({ siteId: e.target.value })}><option value="" disabled>Choose</option>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}<option value="none">Not at a site</option></select></div>}
    <div className="field"><label htmlFor="title">In a few words</label><input id="title" className="input" required minLength={3} maxLength={160} value={v.title} onChange={(e) => set({ title: e.target.value })} autoComplete="off" /></div>
    <div className="field"><label htmlFor="body">Details</label><textarea id="body" className="input" maxLength={20000} value={v.body} onChange={(e) => set({ body: e.target.value })} /></div>
    {type === "intelligence" && ([["source", "How reliable is the source?"], ["information", "How is it known?"], ["handling", "Who may have it?"]] as const).map(([k, label]) => <div key={k} className="field"><label htmlFor={k}>{label}</label><select id={k} className="input" required value={v[k]} onChange={(e) => set({ [k]: e.target.value })}><option value="" disabled>Choose</option>{grading[k].map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></div>)}
    {type === "statement" && <div className="field"><label className="check" style={{ fontWeight: 400 }}><input type="checkbox" checked={v.sign} onChange={(e) => set({ sign: e.target.checked })} /><span>Sign this as a formal witness statement</span></label>{v.sign && <><p className="note small">{statementDeclaration}</p><label htmlFor="signed">Type your full name to sign</label><input id="signed" className="input" required minLength={3} maxLength={120} value={v.signed} onChange={(e) => set({ signed: e.target.value })} autoComplete="off" /><p className="small muted">A signed statement cannot be changed afterwards.</p></>}</div>}
    {critical && <div className="field"><label htmlFor="priority">How serious is it?</label><select id="priority" className="input" value={v.priority} onChange={(e) => set({ priority: e.target.value })}><option value="normal">Routine</option><option value="high">Serious</option><option value="critical">Critical: tell the control room now</option></select></div>}
    {takesFiles && <div className="field"><span className="label">Photos and files</span><input ref={picker} type="file" className="sr" tabIndex={-1} aria-label="Add photos or files" multiple accept="image/*,video/*,audio/*,.pdf" onChange={(e) => { const picked = Array.from(e.target.files ?? []); setFiles((f) => [...f, ...picked]); e.target.value = ""; }} />
      {files.map((f, i) => <div key={i} className="note row between"><span style={{ overflowWrap: "anywhere" }}>{f.name}</span><button type="button" className="link" onClick={() => setFiles((l) => l.filter((_, n) => n !== i))}>Remove</button></div>)}
      <button type="button" className="btn quiet" onClick={() => picker.current?.click()}>Add a photo or file</button></div>}
    <button className="btn wide-btn" disabled={busy}>{busy ? "Sending…" : "Send"}</button>
    <p className="small muted">Your draft is saved on this phone as you type.</p>
  </form>;
}

export type Check = { id: string; title: string; dueAt: string; interval: number };
/** Asking for help takes two deliberate taps. The location goes with it if the phone has one by then; it never waits for it. */
export function Assistance({ person, sites, controlPhone, compact }: { person: string; sites: Site[]; controlPhone: string; /** A small red button, for the top of a conversation. */ compact?: boolean }) {
  const box = useRef<HTMLDialogElement>(null);
  const place = useRef("");
  const [end, setEnd] = useState<Outcome>(null);
  const [busy, setBusy] = useState(false);
  const [site, setSite] = useState(sites[0]?.id ?? "");
  const [seenAt, setSeenAt] = useState("");
  const battery = useRef("");
  const show = () => { setEnd(null); place.current = ""; box.current?.showModal(); void (navigator as { getBattery?: () => Promise<{ level: number }> }).getBattery?.().then((b) => { battery.current = `\nPhone battery: ${Math.round(b.level * 100)}%.`; }, () => undefined); navigator.geolocation?.getCurrentPosition((p) => { place.current = `${p.coords.latitude.toFixed(5)}, ${p.coords.longitude.toFixed(5)} (within ${Math.round(p.coords.accuracy)} m)`; setSeenAt("Your location will be sent."); }, () => setSeenAt("Your location is not available."), { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 }); };
  const [quiet, setQuiet] = useState(false);
  async function send(discreet: boolean) {
    setBusy(true); setQuiet(discreet);
    const id = crypto.randomUUID();
    await queueAction(person, "Assistance request", "record.create", { id, type: "assistance_request", title: "Officer needs assistance", siteId: site || null, body: (place.current ? `Location: ${place.current}` : "Location not available.") + battery.current, discreet, occurredAt: new Date().toISOString() });
    setEnd(say(await flush(person), id)); setBusy(false);
  }
  return <>{compact ? <button type="button" className="btn sos-small" onClick={show}><Siren aria-hidden />Emergency</button> : <button type="button" className="sos" onClick={show}><span className="sos-icon"><Siren aria-hidden /></span><span><b>I need assistance</b><small>Tells the control room straight away</small></span></button>}
    <dialog ref={box} aria-label="Ask for assistance"><div className="stack">{end ? <><h2>{end.state === "sent" ? "The control room has been told" : "This has NOT been sent"}</h2><p>{end.state === "sent" ? quiet ? "They have been asked not to call or radio you." : "Stay on your radio or phone." : "You have no signal. It will send when you do. Call instead if you can."}</p></> : <><h2>Tell the control room you need help?</h2><p>An alert goes to every controller and supervisor for the site. {seenAt}</p>
      {sites.length > 1 && <div className="field"><label htmlFor="hsite">Site</label><select id="hsite" className="input" value={site} onChange={(e) => setSite(e.target.value)}>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>}
      <button className="btn danger" disabled={busy} onClick={() => send(false)}>{busy ? "Sending…" : "Yes, send for help"}</button><button className="btn quiet" disabled={busy} onClick={() => send(true)}>Send quietly: do not call or radio me</button></>}
      <p>In danger now? <a className="strong" href="tel:999">Call 999</a>.{controlPhone && <> Control room: <a className="strong" href={`tel:${controlPhone}`}>{controlPhone}</a>.</>}</p>
      <button className="btn quiet" onClick={() => box.current?.close()}>{end ? "Close" : "Cancel"}</button></div></dialog></>;
}

type Point = { id: string; name: string; site: string; needsCode: boolean; questions: string[]; lastAt: string | null; lastBy: string | null };
type Method = "tap" | "typed" | "qr" | "nfc";
type Tag = { scan(options: { signal: AbortSignal }): Promise<void>; onreading: ((e: { message: { records: { recordType: string; data?: DataView; encoding?: string }[] } }) => void) | null };
export function Patrol({ person, points }: { person: string; points: Point[] }) {
  const router = useRouter();
  const [done, setDone] = useState<Record<string, string>>({});
  const [open, setOpen] = useState("");
  const [asking, setAsking] = useState<{ point: Point; code: string; method: Method } | null>(null);
  const [answers, setAnswers] = useState<Record<number, boolean>>({});
  const [camera, setCamera] = useState(false);
  const [said, setSaid] = useState("");
  const [now, setNow] = useState(0);
  const [nfc, setNfc] = useState(false);
  useEffect(() => { const look = () => setNow(Date.now()); const f = setTimeout(() => { look(); setNfc("NDEFReader" in window); }, 0); const t = setInterval(look, 30_000); return () => { clearTimeout(f); clearInterval(t); }; }, []);
  async function visit(p: Point, code: string, method: Method, given: { q: string; yes: boolean }[] = [], note = "") {
    const id = crypto.randomUUID();
    await queueAction(person, `Checkpoint: ${p.name}`, "patrol.scan", { id, checkpointId: p.id, code, method, answers: given, note, at: new Date().toISOString() });
    const r = say(await flush(person), id);
    setDone((d) => ({ ...d, [p.id]: r.state === "sent" ? (given.some((a) => !a.yes) ? "Recorded, and your supervisor has been told" : "Recorded") : r.state === "kept" ? "Saved on this phone" : r.why }));
    if (r.state === "refused") { for (const e of await waiting(person)) if (e.problem && e.action?.input.id === id) await discard(e.key!); } else setOpen("");
    if (r.state === "sent") router.refresh();
  }
  /** Asks this checkpoint's questions first, if it has any. */
  const arrive = (point: Point, code: string, method: Method) => { setSaid(""); if (!point.questions.length) return void visit(point, code, method); setAnswers({}); setAsking({ point, code, method }); };
  const read = (text: string, method: Method) => { setCamera(false); const tag = readTag(text), point = tag && points.find((p) => p.id === tag.id); if (point) arrive(point, tag.code, method); else setSaid("That code is not one of your checkpoints."); };
  async function tap() {
    const Reader = (window as unknown as { NDEFReader: new () => Tag }).NDEFReader, stop = new AbortController(), reader = new Reader();
    reader.onreading = (e) => { const r = e.message.records.find((x) => x.recordType === "text"); if (r?.data) { stop.abort(); read(new TextDecoder(r.encoding).decode(r.data), "nfc"); } };
    try { await reader.scan({ signal: stop.signal }); setSaid("Hold your phone against the tag."); } catch { setSaid("Your phone could not read tags. Scan the printed code instead."); }
  }
  if (asking) return <form className="panel form" onSubmit={(e) => { e.preventDefault(); const { point, code, method } = asking, note = String(new FormData(e.currentTarget).get("note") ?? ""); void visit(point, code, method, point.questions.map((q, i) => ({ q, yes: answers[i] })), note); setAsking(null); }}>
    <h2>{asking.point.name}</h2>{asking.point.questions.map((q, i) => <fieldset key={i} className="field" style={{ border: 0, padding: 0, margin: 0 }}><legend className="label">{q}</legend><div className="row">{[true, false].map((yes) => <label key={String(yes)} className="check"><input type="radio" name={`q${i}`} required checked={answers[i] === yes} onChange={() => setAnswers((a) => ({ ...a, [i]: yes }))} /><span>{yes ? "Yes" : "No"}</span></label>)}</div></fieldset>)}
    {Object.values(answers).includes(false) && <div className="field"><label htmlFor="pnote">What is wrong?</label><textarea id="pnote" name="note" className="input" required maxLength={1000} /></div>}
    <div className="row"><button className="btn">Record</button><button type="button" className="btn quiet" onClick={() => setAsking(null)}>Cancel</button></div></form>;
  return <>{points.some((p) => p.needsCode) && (camera ? <Scanner onText={(t) => read(t, "qr")} onClose={() => setCamera(false)} /> : <div className="row"><button className="btn" onClick={() => { setSaid(""); setCamera(true); }}>Scan a code</button>{nfc && <button className="btn quiet" onClick={tap}>Tap a tag</button>}</div>)}{said && <p className="strong" role="status">{said}</p>}
    <ul className="panel flush list">{points.map((p) => <li key={p.id} style={{ display: "grid", gap: 10 }}><div className="row between" style={{ flexWrap: "nowrap" }}><div><strong>{p.name}</strong><div className="small muted">{p.site}. {p.lastAt ? `Last visited ${now ? `${spanText(now - Date.parse(p.lastAt))} ago` : ""}` : "Not visited yet"}</div></div><button className="btn small" onClick={() => (p.needsCode ? setOpen(open === p.id ? "" : p.id) : arrive(p, "", "tap"))}>{p.needsCode ? "Enter code" : "I am here"}</button></div>
    {open === p.id && <form className="row" onSubmit={(e) => { e.preventDefault(); arrive(p, String(new FormData(e.currentTarget).get("code")), "typed"); }}><input className="input" style={{ flex: 1, width: "auto" }} name="code" aria-label={`Code at ${p.name}`} placeholder="Code at the checkpoint" required autoFocus autoComplete="off" autoCapitalize="characters" /><button className="btn">Record</button></form>}
    {done[p.id] && <p className="small strong" role="status">{done[p.id]}</p>}</li>)}</ul></>;
}
/** Told once for each version of a briefing. */
export function ReadBriefing({ person, id, title }: { person: string; id: string; title: string }) {
  const router = useRouter(), [said, setSaid] = useState("");
  return said ? <p className="small strong" role="status">{said}</p> : <button type="button" className="btn small" onClick={async () => { await queueAction(person, `Read: ${title}`, "briefing.read", { id }); const r = say(await flush(person), id); setSaid(r.state === "sent" ? "Thank you" : r.why); if (r.state === "sent") router.refresh(); }}>I have read this</button>;
}
