"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { discard, flush, queueAction, queueFile, retry, waiting, type Entry } from "@/lib/outbox";
import { mimeOf } from "@/lib/client";
import { spanText, timeText } from "@/domain/time";
import { Countdown } from "./form";
import { Slide } from "./slide";

const say = (r: Awaited<ReturnType<typeof flush>>, id: string) => {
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
export function EntryForm({ person, type, sites, hint, critical, files: takesFiles, here }: { here: string; person: string; type: string; sites: Site[]; hint: string; critical: boolean; files: boolean }) {
  const store = `vardren.draft.${person}.${type}`;
  const blank = { siteId: here || (sites.length === 1 ? sites[0].id : ""), title: "", body: "", priority: "normal" };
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
    await queueAction(person, v.title, "record.create", { id, type, ...v, siteId: v.siteId && v.siteId !== "none" ? v.siteId : null, occurredAt: new Date().toISOString() });
    for (const f of files) await queueFile(person, id, f, mimeOf(f));
    localStorage.removeItem(store);
    const result = say(await flush(person), id);
    setBusy(false); setEnd(result); setV(blank); setFiles([]);
    scrollTo({ top: 0 });
  }
  if (end) return <div className={`next ${end.state === "refused" ? "alarm" : ""}`} role="status"><h2>{end.state === "sent" ? "Sent" : end.state === "kept" ? "Saved on this phone" : "Not accepted"}</h2><p>{end.state === "sent" ? <>Your reference is <span className="mono strong">{end.reference}</span>.</> : end.why}{end.state === "refused" && " What you wrote is kept. Tap the status at the top of the screen."}</p><a className="btn" href="/field">Done</a><button className="btn quiet" onClick={() => setEnd(null)}>Write another</button></div>;
  return <form className="form" onSubmit={send}>
    <p className="muted">{hint}</p>
    {sites.length !== 1 && <div className="field"><label htmlFor="site">Site</label><select id="site" className="input" required value={v.siteId} onChange={(e) => set({ siteId: e.target.value })}><option value="" disabled>Choose</option>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}<option value="none">Not at a site</option></select></div>}
    <div className="field"><label htmlFor="title">In a few words</label><input id="title" className="input" required minLength={3} maxLength={160} value={v.title} onChange={(e) => set({ title: e.target.value })} autoComplete="off" /></div>
    <div className="field"><label htmlFor="body">Details</label><textarea id="body" className="input" maxLength={20000} value={v.body} onChange={(e) => set({ body: e.target.value })} /></div>
    {critical && <div className="field"><label htmlFor="priority">How serious is it?</label><select id="priority" className="input" value={v.priority} onChange={(e) => set({ priority: e.target.value })}><option value="normal">Routine</option><option value="high">Serious</option><option value="critical">Critical: tell the control room now</option></select></div>}
    {takesFiles && <div className="field"><span className="label">Photos and files</span><input ref={picker} type="file" className="sr" tabIndex={-1} aria-label="Add photos or files" multiple accept="image/*,video/*,audio/*,.pdf" onChange={(e) => { const picked = Array.from(e.target.files ?? []); setFiles((f) => [...f, ...picked]); e.target.value = ""; }} />
      {files.map((f, i) => <div key={i} className="note row between"><span style={{ overflowWrap: "anywhere" }}>{f.name}</span><button type="button" className="link" onClick={() => setFiles((l) => l.filter((_, n) => n !== i))}>Remove</button></div>)}
      <button type="button" className="btn quiet" onClick={() => picker.current?.click()}>Add a photo or file</button></div>}
    <button className="btn wide-btn" disabled={busy}>{busy ? "Sending…" : "Send"}</button>
    <p className="small muted">Your draft is saved on this phone as you type.</p>
  </form>;
}

export type Check = { id: string; title: string; dueAt: string; interval: number };
/** The lone-worker clock. Works without signal, but says plainly that nobody can see it until it has been sent. */
export function LoneWorker({ person, server, sites, controlPhone, shiftLine }: { /** The shift this sits inside, shown on the same card. */ shiftLine: { title: string; site: string } | null; person: string; server: Check | null; sites: Site[]; controlPhone: string }) {
  const store = `vardren.check.${person}`;
  const [check, setCheck] = useState<Check | null>(server);
  const [unsent, setUnsent] = useState(false);
  const [late, setLate] = useState(false);
  const [soon, setSoon] = useState(false);
  const [starting, setStarting] = useState(false);
  const [busy, setBusy] = useState(false);
  const key = server ? server.id + server.dueAt : "";
  useEffect(() => {
    // What is on the phone wins while there are unsent check-ins. Otherwise the server does.
    const settle = async () => {
      const left = (await waiting(person).catch(() => [])).filter((e) => e.action && !e.problem && ["record.create", "record.checkIn", "record.move"].includes(e.action.name) && (e.action.name !== "record.create" || e.action.input.type === "lone_worker_check"));
      setUnsent(left.length > 0);
      if (left.length) setCheck(JSON.parse(localStorage.getItem(store) ?? "null")); else { localStorage.removeItem(store); setCheck(server); }
    };
    void settle();
    window.addEventListener("vardren-outbox", settle);
    return () => window.removeEventListener("vardren-outbox", settle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, store, person]);
  useEffect(() => { const told = { at: 0 }; const look = () => { const left = check ? Date.parse(check.dueAt) - Date.now() : Infinity; setLate(left < 0); setSoon(left >= 0 && left < 300_000); const mark = left < 0 ? 3 : left < 60_000 ? 2 : left < 300_000 ? 1 : 0; if (mark > told.at) navigator.vibrate?.(mark === 3 ? [600, 200, 600, 200, 600] : [300, 150, 300]); told.at = mark; }; const first = setTimeout(look, 0); const t = setInterval(look, 1000); return () => { clearTimeout(first); clearInterval(t); }; }, [check]);
  async function change(next: Check | null, label: string, name: string, input: Record<string, unknown>) {
    setBusy(true);
    localStorage.setItem(store, JSON.stringify(next)); setCheck(next);
    await queueAction(person, label, name, input);
    setUnsent(true);
    const r = await flush(person);
    setBusy(false); setStarting(false);
    if (r.stopped !== "offline" && r.stopped !== "signed-out") location.reload();
  }
  const warning = unsent && <p className="strong">No signal: the control room cannot see this yet.{controlPhone && <> Call them on <a href={`tel:${controlPhone}`}>{controlPhone}</a>.</>}</p>;
  if (check) return <section className={`next lone ${late ? "alarm" : ""}`} aria-label="Lone-worker check">{shiftLine && <div><h2>{shiftLine.title}</h2><p className="small">{shiftLine.site}</p></div>}<div><p className="strong">{late ? "You have missed a check-in" : soon ? "Check in now, it is nearly due" : "Next check-in"}</p><Countdown className="big" to={check.dueAt} /><p className="small" style={{ marginTop: 6 }}>{check.title}. Every {check.interval} minutes.</p></div>{warning}
    <Slide label="Slide to check in" disabled={busy} onDone={() => { const at = new Date(); void change({ ...check, dueAt: new Date(at.getTime() + check.interval * 60_000).toISOString() }, "I am safe", "record.checkIn", { id: check.id, at: at.toISOString() }); }} />
    <button className="btn quiet" disabled={busy} onClick={() => change(null, "Finished lone working", "record.move", { id: check.id, to: "resolved" })}>I have finished lone working</button></section>;
  return <section className="panel stack"><div className="row between"><h2>Working alone?</h2>{!starting && <button className="btn small" onClick={() => setStarting(true)}>Start check-ins</button>}</div>{warning}
    {starting && <form className="form" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget), id = crypto.randomUUID(), at = new Date(), interval = Number(f.get("every")), title = String(f.get("where")); void change({ id, title, interval, dueAt: new Date(at.getTime() + interval * 60_000).toISOString() }, "Started lone working", "record.create", { id, type: "lone_worker_check", title, siteId: String(f.get("site") ?? "") || null, checkInMinutes: interval, occurredAt: at.toISOString() }); }}>
      <div className="field"><label htmlFor="where">Where will you be?</label><input id="where" name="where" className="input" required minLength={3} maxLength={160} autoComplete="off" /></div>
      {sites.length > 0 && <div className="field"><label htmlFor="lwsite">Site</label><select id="lwsite" name="site" className="input">{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>}
      <div className="field"><label htmlFor="every">Check in every</label><select id="every" name="every" className="input" defaultValue="30"><option value="15">15 minutes</option><option value="30">30 minutes</option><option value="60">1 hour</option><option value="120">2 hours</option></select></div>
      <button className="btn" disabled={busy}>Start</button></form>}</section>;
}

/** Asking for help takes two deliberate taps. The location goes with it if the phone has one by then; it never waits for it. */
export function Assistance({ person, sites, controlPhone }: { person: string; sites: Site[]; controlPhone: string }) {
  const box = useRef<HTMLDialogElement>(null);
  const place = useRef("");
  const [end, setEnd] = useState<Outcome>(null);
  const [busy, setBusy] = useState(false);
  const [site, setSite] = useState(sites[0]?.id ?? "");
  const [seenAt, setSeenAt] = useState("");
  const battery = useRef("");
  const show = () => { setEnd(null); place.current = ""; box.current?.showModal(); void (navigator as { getBattery?: () => Promise<{ level: number }> }).getBattery?.().then((b) => { battery.current = `\nPhone battery: ${Math.round(b.level * 100)}%.`; }, () => undefined); navigator.geolocation?.getCurrentPosition((p) => { place.current = `${p.coords.latitude.toFixed(5)}, ${p.coords.longitude.toFixed(5)} (within ${Math.round(p.coords.accuracy)} m)`; setSeenAt("Your location will be sent."); }, () => setSeenAt("Your location is not available."), { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 }); };
  async function send() {
    setBusy(true);
    const id = crypto.randomUUID();
    await queueAction(person, "Assistance request", "record.create", { id, type: "assistance_request", title: "Officer needs assistance", siteId: site || null, body: (place.current ? `Location: ${place.current}` : "Location not available.") + battery.current, occurredAt: new Date().toISOString() });
    setEnd(say(await flush(person), id)); setBusy(false);
  }
  return <><button type="button" className="btn danger wide-btn" onClick={show}>I need assistance</button>
    <dialog ref={box} aria-label="Ask for assistance"><div className="stack">{end ? <><h2>{end.state === "sent" ? "The control room has been told" : "This has NOT been sent"}</h2><p>{end.state === "sent" ? "Stay on your radio or phone." : "You have no signal. It will send when you do. Call instead if you can."}</p></> : <><h2>Tell the control room you need help?</h2><p>An alert goes to every controller and supervisor for the site. {seenAt}</p>
      {sites.length > 1 && <div className="field"><label htmlFor="hsite">Site</label><select id="hsite" className="input" value={site} onChange={(e) => setSite(e.target.value)}>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>}
      <button className="btn danger" disabled={busy} onClick={send}>{busy ? "Sending…" : "Yes, send for help"}</button></>}
      <p>In danger now? <a className="strong" href="tel:999">Call 999</a>.{controlPhone && <> Control room: <a className="strong" href={`tel:${controlPhone}`}>{controlPhone}</a>.</>}</p>
      <button className="btn quiet" onClick={() => box.current?.close()}>{end ? "Close" : "Cancel"}</button></div></dialog></>;
}

/** Book on and off. The time recorded is when it was tapped, even if it sends later. */
export function BookOn({ person, shift, quiet }: { person: string; shift: { id: string; status: string }; quiet?: boolean }) {
  const router = useRouter();
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const starting = shift.status !== "on";
  async function go() {
    setBusy(true);
    await queueAction(person, starting ? "Started shift" : "Finished shift", starting ? "shift.start" : "shift.finish", { id: shift.id, at: new Date().toISOString() });
    const r = say(await flush(person), shift.id);
    setBusy(false);
    if (r.state === "sent") return router.refresh();
    setNote({ text: r.state === "kept" ? `Time saved on this phone. ${r.why}` : r.why, bad: r.state === "refused" });
    if (r.state === "refused") for (const e of await waiting(person)) if (e.problem && e.action?.input.id === shift.id) await discard(e.key!);
  }
  const off = busy || note?.bad === false;
  return <>{quiet ? <button className="btn quiet" disabled={off} onClick={go}>Finish shift</button> : <Slide key={shift.status} label={starting ? "Slide to start shift" : "Slide to finish shift"} disabled={off} onDone={go} />}{note && <p className="strong" role="status">{note.text}</p>}</>;
}

type Point = { id: string; name: string; site: string; needsCode: boolean; lastAt: string | null; lastBy: string | null };
export function Patrol({ person, points }: { person: string; points: Point[] }) {
  const router = useRouter();
  const [done, setDone] = useState<Record<string, string>>({});
  const [open, setOpen] = useState("");
  const [now, setNow] = useState(0);
  useEffect(() => { const look = () => setNow(Date.now()); const f = setTimeout(look, 0); const t = setInterval(look, 30_000); return () => { clearTimeout(f); clearInterval(t); }; }, []);
  async function visit(p: Point, code: string) {
    const id = crypto.randomUUID();
    await queueAction(person, `Checkpoint: ${p.name}`, "patrol.scan", { id, checkpointId: p.id, code, at: new Date().toISOString() });
    const r = say(await flush(person), id);
    setDone((d) => ({ ...d, [p.id]: r.state === "sent" ? "Recorded" : r.state === "kept" ? "Saved on this phone" : r.why }));
    if (r.state === "refused") { for (const e of await waiting(person)) if (e.problem && e.action?.input.id === id) await discard(e.key!); } else setOpen("");
    if (r.state === "sent") router.refresh();
  }
  return <ul className="panel flush list">{points.map((p) => <li key={p.id} style={{ display: "grid", gap: 10 }}><div className="row between" style={{ flexWrap: "nowrap" }}><div><strong>{p.name}</strong><div className="small muted">{p.site}. {p.lastAt ? `Last visited ${now ? `${spanText(now - Date.parse(p.lastAt))} ago` : ""}` : "Not visited yet"}</div></div><button className="btn small" onClick={() => (p.needsCode ? setOpen(open === p.id ? "" : p.id) : visit(p, ""))}>{p.needsCode ? "Enter code" : "I am here"}</button></div>
    {open === p.id && <form className="row" onSubmit={(e) => { e.preventDefault(); void visit(p, String(new FormData(e.currentTarget).get("code"))); }}><input className="input" style={{ flex: 1, width: "auto" }} name="code" aria-label={`Code at ${p.name}`} placeholder="Code at the checkpoint" required autoFocus autoComplete="off" autoCapitalize="characters" /><button className="btn">Record</button></form>}
    {done[p.id] && <p className="small strong" role="status">{done[p.id]}</p>}</li>)}</ul>;
}
