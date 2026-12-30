"use client";
import { CheckCircle2, Clock, CloudOff, MapPin, ShieldCheck, Timer } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { metresBetween } from "@/domain/patrol";
import { dayText, spanText, timeText } from "@/domain/time";
import { discard, flush, queueAction, waiting } from "@/lib/outbox";
import { say, type Check } from "./field";
import { Hold } from "./hold";

type Slip = { what: string; at: string; sent: boolean; id: string };
const words: Record<string, string> = { "I am safe": "Checked in", "Clocked in": "Clocked in", "Clocked out": "Clocked out", "Started lone working": "Check-ins started", "Finished lone working": "Check-ins stopped" };
const seconds = (at: string) => new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Europe/London" });
type Shift = { id: string; status: string; siteId: string; site: string; startsAt: string; endsAt: string; startedAt: string | null };

/**
 * The officer's duty card: one card for clocking in, being on shift, lone-worker check-ins and clocking out, after the pattern of dedicated
 * lone-worker apps. When check-ins are running the card is about one thing, the next check-in: a ring counting down and one large
 * "I'm safe" button. Due soon it turns amber and buzzes; missed, it turns red. Everything works without signal and says so.
 */
export function Duty({ person, shift, near, lone, place, server, controlPhone, sites }: {
  person: string; shift: Shift | null; /** The shift starts within the hour, or is on. */ near: boolean; /** Minutes between check-ins when the site is a lone-working site. */ lone: number | null;
  place?: { lat: number; lng: number }; server: Check | null; controlPhone: string; sites: { id: string; name: string }[];
}) {
  const router = useRouter();
  const store = `vardren.check.${person}`;
  const [check, setCheck] = useState<Check | null>(server);
  const [unsent, setUnsent] = useState(false);
  const [now, setNow] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const [alone, setAlone] = useState(Boolean(lone));
  const [every, setEvery] = useState(lone ?? 30);
  const [choosing, setChoosing] = useState(false);
  const [where, setWhere] = useState("");
  const on = shift?.status === "on";
  const key = server ? server.id + server.dueAt : "";
  // A receipt for the last clock-in, clock-out or check-in, so nobody is left wondering whether it registered. Kept on the phone for 12 hours.
  const slipKey = `vardren.receipt.${person}`;
  const [slip, setSlip] = useState<Slip | null>(null);
  const saveSlip = (x: Slip | null) => { setSlip(x); try { if (x) localStorage.setItem(slipKey, JSON.stringify(x)); else localStorage.removeItem(slipKey); } catch { /* storage unavailable */ } };
  const storedSlip = (): Slip | null => { try { const x = JSON.parse(localStorage.getItem(slipKey) ?? "null") as Slip | null; return x && Date.now() - Date.parse(x.at) < 12 * 3_600_000 ? x : null; } catch { return null; } };
  useEffect(() => { const first = setTimeout(() => setSlip(storedSlip()), 0); return () => clearTimeout(first); }, [slipKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // What is on the phone wins while it has unsent check-ins; otherwise the server does.
  useEffect(() => {
    const settle = async () => {
      const left = (await waiting(person).catch(() => [])).filter((e) => e.action && !e.problem && ["record.create", "record.checkIn", "record.move", "shift.finish"].includes(e.action.name) && (e.action.name !== "record.create" || e.action.input.type === "lone_worker_check"));
      setUnsent(left.length > 0);
      if (!left.length) { const x = storedSlip(); if (x && !x.sent) saveSlip({ ...x, sent: true }); }
      if (left.length) { try { setCheck(JSON.parse(localStorage.getItem(store) ?? "null")); } catch { setCheck(server); } } else { try { localStorage.removeItem(store); } catch { /* none kept */ } setCheck(server); }
    };
    void settle();
    window.addEventListener("vardren-outbox", settle);
    return () => window.removeEventListener("vardren-outbox", settle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, store, person]);

  // The clock, and a buzz at five minutes, one minute and when missed.
  useEffect(() => {
    const told = { at: 0 };
    const tick = () => {
      const t = Date.now(); setNow(t);
      if (!check) return;
      const left = Date.parse(check.dueAt) - t, mark = left < 0 ? 3 : left < 60_000 ? 2 : left < 300_000 ? 1 : 0;
      if (mark > told.at) navigator.vibrate?.(mark === 3 ? [600, 200, 600, 200, 600] : [300, 150, 300]);
      told.at = mark;
    };
    const first = setTimeout(tick, 0), t = setInterval(tick, 1000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [check]);

  const keep = (next: Check | null) => { try { localStorage.setItem(store, JSON.stringify(next)); } catch { /* storage unavailable: the server still has it */ } setCheck(next); };
  /** Queue, send if possible, and say what happened. Nothing reloads the page. */
  async function send(label: string, name: string, input: Record<string, unknown>, id: string) {
    const x: Slip = { what: words[label] ?? label, at: new Date().toISOString(), sent: false, id };
    saveSlip(x);
    await queueAction(person, label, name, input);
    setUnsent(true); window.dispatchEvent(new Event("vardren-outbox"));
    const r = say(await flush(person), id);
    window.dispatchEvent(new Event("vardren-outbox"));
    if (r.state === "refused") { saveSlip(null); for (const e of await waiting(person)) if (e.problem && e.action?.input.id === id) await discard(e.key!); }
    else if (r.state === "sent") saveSlip({ ...x, sent: true });
    return r;
  }
  const report = (r: ReturnType<typeof say>, done: string) => { setNote(r.state === "sent" ? null : { text: r.state === "kept" ? `${done} on this phone. ${r.why}` : r.why, bad: r.state === "refused" }); if (r.state === "sent") router.refresh(); };

  async function safe() {
    if (!check || busy) return;
    setBusy(true);
    const at = new Date();
    keep({ ...check, dueAt: new Date(at.getTime() + check.interval * 60_000).toISOString() });
    report(await send("I am safe", "record.checkIn", { id: check.id, at: at.toISOString() }, check.id), "Check-in saved");
    setBusy(false);
  }
  async function startChecks(minutes: number, title: string, siteId: string | null, at = new Date()) {
    const id = crypto.randomUUID();
    keep({ id, title, interval: minutes, dueAt: new Date(at.getTime() + minutes * 60_000).toISOString() });
    return send("Started lone working", "record.create", { id, type: "lone_worker_check", title, siteId, checkInMinutes: minutes, occurredAt: at.toISOString() }, id);
  }
  async function stopChecks() {
    if (!check) return;
    setBusy(true); const id = check.id; keep(null);
    report(await send("Finished lone working", "record.move", { id, to: "resolved" }, id), "Saved");
    setBusy(false);
  }
  async function clock() {
    if (!shift) return;
    setBusy(true); setNote(null);
    const at = new Date(), starting = !on;
    const distance = starting && place ? await new Promise<number | null>((done) => { if (!navigator.geolocation) return done(null); setTimeout(() => done(null), 9000); navigator.geolocation.getCurrentPosition((g) => done(metresBetween({ lat: g.coords.latitude, lng: g.coords.longitude }, place)), () => done(null), { enableHighAccuracy: true, timeout: 8000, maximumAge: 60_000 }); }) : null;
    if (!starting) keep(null);
    const r = await send(starting ? "Clocked in" : "Clocked out", starting ? "shift.start" : "shift.finish", { id: shift.id, at: at.toISOString(), ...(starting && { distance }) }, shift.id);
    if (starting && alone && r.state !== "refused") {
      const c = await startChecks(every, `Working alone at ${shift.site}`, shift.siteId, at);
      if (c.state === "refused") { setBusy(false); setNote({ text: `You are clocked in, but check-ins did not start: ${c.why}`, bad: true }); return router.refresh(); }
      const x = storedSlip(); if (x) saveSlip({ ...x, what: "Clocked in, check-ins started", sent: x.sent && r.state === "sent" });
    }
    report(r, starting ? "Clock-in saved" : "Clock-out saved");
    setBusy(false);
  }

  const left = check && now !== null ? Date.parse(check.dueAt) - now : null;
  const late = left !== null && left < 0, soon = left !== null && left >= 0 && left < 300_000;
  const mmss = (ms: number) => { const s = Math.floor(Math.abs(ms) / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h}:${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}` : `${m}:${String(s % 60).padStart(2, "0")}`; };
  const hm = (ms: number) => { const m = Math.floor(Math.max(0, ms) / 60_000); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`; };
  const offline = unsent && <p className="duty-offline" role="status">No signal: the control room cannot see this yet.{controlPhone && <> Call <a href={`tel:${controlPhone}`}>{controlPhone}</a> if you need them.</>}</p>;
  const said = <>{note && <p className={`duty-note ${note.bad ? "bad" : ""}`} role="status">{note.text}</p>}
    {slip && <p className={`receipt ${slip.sent ? "ok" : "wait"}`} role="status">{slip.sent ? <CheckCircle2 aria-hidden /> : <CloudOff aria-hidden />}<span><b>{slip.what} at {seconds(slip.at)}</b>{slip.sent ? "Received by your office" : "Saved on this phone. It sends by itself when you have signal."}</span></p>}</>;
  const shiftLine = shift && <p className="duty-meta"><MapPin aria-hidden />{shift.site}{(on || !near) && <span aria-hidden>·</span>}{on ? <>since {timeText(shift.startedAt ?? shift.startsAt)}, until {timeText(shift.endsAt)}</> : near ? null : <>{dayText(shift.startsAt)} {timeText(shift.startsAt)} to {timeText(shift.endsAt)}</>}</p>;
  const clockOut = on && <Hold key="out" label={busy ? "Clocking out…" : "Clock out"} hint="Press and hold" tone="dark" disabled={busy} onDone={clock} />;

  // 1. Check-ins running: the ring and "I'm safe".
  if (check) {
    const share = left === null ? 1 : Math.max(0, Math.min(1, left / (check.interval * 60_000))), r = 52, c = 2 * Math.PI * r;
    return <section className={`duty lone ${late ? "late" : soon ? "soon" : ""}`} aria-label="Lone working">
      <div className="duty-top"><span className="duty-chip"><Timer aria-hidden />Lone working · every {check.interval < 60 ? `${check.interval} min` : spanText(check.interval * 60_000)}</span></div>
      <div className="duty-ring" role="timer" aria-label={late ? `Check-in missed ${mmss(left!)} ago` : `Next check-in in ${left === null ? "" : mmss(left)}`}>
        <svg viewBox="0 0 120 120" aria-hidden><circle className="track" cx="60" cy="60" r={r} />{!late && <circle className="arc" cx="60" cy="60" r={r} strokeDasharray={`${share * c} ${c}`} transform="rotate(-90 60 60)" />}</svg>
        <div aria-hidden><span>{late ? "Missed by" : soon ? "Check in now" : "Next check-in"}</span><strong>{left === null ? "--:--" : mmss(left)}</strong><span>{late ? "The control room has been told" : `due ${timeText(check.dueAt)}`}</span></div>
      </div>
      <button type="button" className="safe" disabled={busy} onClick={safe}><ShieldCheck aria-hidden />{busy ? "Sending…" : late ? "I'm safe, check in now" : "I'm safe"}</button>
      {offline}{said}
      <p className="duty-meta"><Clock aria-hidden />{check.title}</p>
      {shiftLine}
      {clockOut}
      {on && <p className="duty-small">Clocking out also stops your check-ins.</p>}
      {!(on && lone) && <button type="button" className="link duty-stop" disabled={busy} onClick={() => { if (confirm("Stop check-ins? Only do this if you are no longer working alone.")) void stopChecks(); }}>{on ? "I am no longer working alone" : "Stop check-ins, I have finished"}</button>}
      {on && lone && <p className="duty-small">This is a lone-working site, so check-ins run until you clock out.</p>}
    </section>;
  }

  // 2. On shift.
  if (shift && on) {
    const start = Date.parse(shift.startedAt ?? shift.startsAt), end = Date.parse(shift.endsAt), done = now === null ? 0 : Math.max(0, Math.min(1, (now - start) / (end - start)));
    const over = now !== null && now > end;
    return <section className={`duty ${over ? "over" : ""}`} aria-label="Your shift">
      <div className="duty-top"><span className="duty-chip on"><i aria-hidden />On shift</span>{over && <span className="duty-chip warn">Shift has ended</span>}</div>
      <div className="duty-time"><strong>{now === null ? "--:--" : hm(now - start)}</strong><span>{over ? "Clock out if you have left" : `${spanText(Math.max(0, end - (now ?? start)))} to go`}</span></div>
      <span className="duty-bar"><i style={{ width: `${Math.round(done * 100)}%` }} /></span>
      {shiftLine}{offline}{said}
      {choosing ? <div className="duty-start"><label className="duty-label" htmlFor="lwwhere">Where will you be?</label><input id="lwwhere" className="input" value={where} onChange={(e) => setWhere(e.target.value)} placeholder={shift.site} maxLength={160} />
          <select className="input" aria-label="Check in every" value={every} onChange={(e) => setEvery(Number(e.target.value))}>{[15, 30, 60, 120].map((n) => <option key={n} value={n}>{n < 60 ? `Check in every ${n} min` : n === 60 ? "Check in every hour" : "Check in every 2 hours"}</option>)}</select><div className="row"><button type="button" className="btn" disabled={busy} onClick={async () => { setBusy(true); report(await startChecks(every, where.trim().length >= 3 ? where.trim() : `Working alone at ${shift.site}`, shift.siteId), "Check-ins saved"); setBusy(false); setChoosing(false); }}>Start check-ins</button><button type="button" className="btn quiet" onClick={() => setChoosing(false)}>Cancel</button></div></div>
        : <button type="button" className="btn quiet duty-alone" onClick={() => setChoosing(true)}><Timer aria-hidden />I am working alone</button>}
      {clockOut}
    </section>;
  }

  // 3. A shift starting within the hour: clock in, choosing check-ins first.
  if (shift && near) {
    const until = now === null ? null : Date.parse(shift.startsAt) - now;
    return <section className="duty clockin" aria-label="Your shift">
      <div className="clockin-head"><div><p className="duty-meta"><MapPin aria-hidden />{shift.site}</p><strong>{timeText(shift.startsAt)} – {timeText(shift.endsAt)}</strong></div>{until !== null && <span className="duty-chip soft">{until > 0 ? `in ${spanText(until)}` : "Now"}</span>}</div>
      {offline}{said}
      <Hold key="in" round label={busy ? "Clocking in…" : "Clock in"} hint="Press and hold" disabled={busy || note?.bad === false} onDone={clock} />
      {lone ? <p className="duty-lonesite"><Timer aria-hidden />Lone-working site: check-ins every {lone < 60 ? `${lone} minutes` : spanText(lone * 60_000)} start when you clock in.</p>
        : <div className="alone-row"><label><input type="checkbox" checked={alone} onChange={(e) => setAlone(e.target.checked)} /><Timer aria-hidden />Working alone</label>
            <select className="every-pick" aria-label="Check in every" title="Check in every" value={every} disabled={!alone} onChange={(e) => setEvery(Number(e.target.value))}>{[15, 30, 60, 120].map((n) => <option key={n} value={n}>{n < 60 ? `${n} min` : n === 60 ? "1 hour" : "2 hours"}</option>)}</select></div>}
      {place && <p className="duty-small">Your distance from the site is recorded when you clock in. Your location is not.</p>}
    </section>;
  }

  // 4. Nothing now: a way to start check-ins anyway.
  return <section className="duty quiet" aria-label="Working alone">
    <div className="duty-top"><span className="duty-chip">{shift ? "Next shift" : "No shift now"}</span></div>
    {shift ? shiftLine : <p className="duty-meta">Nothing booked in the next two weeks.</p>}
    {offline}{said}
    {choosing ? <div className="duty-start"><label className="duty-label" htmlFor="lwwhere">Where will you be?</label><input id="lwwhere" className="input" value={where} onChange={(e) => setWhere(e.target.value)} required minLength={3} maxLength={160} />
        {sites.length > 0 && <select className="input" aria-label="Site" id="lwsite" defaultValue={sites[0].id}>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}
        <select className="input" aria-label="Check in every" value={every} onChange={(e) => setEvery(Number(e.target.value))}>{[15, 30, 60, 120].map((n) => <option key={n} value={n}>{n < 60 ? `Check in every ${n} min` : n === 60 ? "Check in every hour" : "Check in every 2 hours"}</option>)}</select><div className="row"><button type="button" className="btn" disabled={busy || where.trim().length < 3} onClick={async () => { setBusy(true); const site = (document.getElementById("lwsite") as HTMLSelectElement | null)?.value || null; report(await startChecks(every, where.trim(), site), "Check-ins saved"); setBusy(false); setChoosing(false); }}>Start check-ins</button><button type="button" className="btn quiet" onClick={() => setChoosing(false)}>Cancel</button></div></div>
      : <button type="button" className="btn quiet duty-alone" onClick={() => setChoosing(true)}><Timer aria-hidden />Working alone? Start check-ins</button>}
  </section>;
}
