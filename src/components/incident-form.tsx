"use client";
import { Ban, Camera, Car, CircleAlert, CircleHelp, Eye, Flame, Hammer, HandFist, Megaphone, Paperclip, Plus, Search, ShoppingBag, TriangleAlert, DoorOpen, UserRound, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { actionsTaken, ages, flags, incidentKinds, kindIds, outcomes, personRoles, type IncidentDetails, type IncidentKind, type Involved } from "@/domain/incident";
import { act, mimeOf, sendFile, sha256 } from "@/lib/client";
import { flush, queueAction, queueFile } from "@/lib/outbox";
import { IncidentView } from "./incident-view";

const icons = { theft: ShoppingBag, violence: HandFist, burglary: DoorOpen, trespass: Ban, damage: Hammer, antisocial: Megaphone, suspicious: Eye, vehicle: Car, fire: Flame, hazard: TriangleAlert, lost: Search, other: CircleHelp } satisfies Record<IncidentKind, unknown>;
const steps = ["What happened", "Place and time", "People and vehicles", "Items", "Details", "Check and send"] as const;
const last = steps.length - 1;
type Priority = "normal" | "high" | "critical";
type Item = { name: string; quantity: string; price: string; outcome: keyof typeof outcomes };
type Values = Omit<IncidentDetails, "kind" | "items"> & { kind: IncidentKind | ""; items: Item[]; siteId: string; when: string; priority: Priority; title: string; body: string; reason: string };
const nobody: Involved = { role: "suspect", name: "", age: "", build: "", clothing: "", features: "", contact: "", known: false };
const empty = (siteId: string, body = ""): Values => ({ kind: "", place: "", flags: [], people: [], vehicles: [], items: [], actions: [], policeRef: "", siteId, when: "", priority: "normal", title: "", body, reason: "" });
const pence = (s: string) => { const n = Number(s.replace(/[£,\s]/g, "")); return s.trim() && Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null; };
const full = (v: Values): IncidentDetails => ({ kind: v.kind || "other", place: v.place.trim(), flags: v.flags, people: v.people, vehicles: v.vehicles.map((x) => ({ ...x, plate: x.plate.toUpperCase().replace(/\s+/g, " ").trim() })), items: v.items.map((i) => ({ name: i.name.trim(), quantity: Math.max(1, Math.min(9999, Math.round(Number(i.quantity)) || 1)), pence: pence(i.price), outcome: i.outcome })), actions: v.actions, policeRef: v.policeRef.trim() });
const flip = <T,>(list: T[], x: T) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

/** What stops someone leaving a step, in words. Empty when nothing does. */
function stop(step: number, v: Values, amending: boolean): string {
  if (step === 0 && !v.kind) return "Choose what happened.";
  if (step === 1 && !amending) {
    if (!v.siteId) return "Choose the site.";
    if (v.when) { const t = new Date(v.when).getTime(), now = Date.now(); if (Number.isNaN(t)) return "Give the date and time."; if (t > now + 60_000) return "That time is in the future."; if (t < now - 31 * 86_400_000) return "That is more than a month ago. Ask your supervisor how to record it."; }
  }
  if (step === 2) { const p = v.people.findIndex((x) => !(x.name || x.age || x.build || x.clothing || x.features).trim()), c = v.vehicles.findIndex((x) => !(x.plate || x.looks).trim()); if (p >= 0) return `Say something about person ${p + 1}, or remove them.`; if (c >= 0) return `Give the registration of vehicle ${c + 1} or say what it looks like, or remove it.`; }
  if (step === 3) { const i = v.items.findIndex((x) => !x.name.trim()), price = v.items.findIndex((x) => x.price.trim() && pence(x.price) === null); if (i >= 0) return `Say what item ${i + 1} is, or remove it.`; if (price >= 0) return `Item ${price + 1}: write the value as a number, such as 24.99.`; }
  if (step === 4 && v.body.trim().length < 10) return "Say what happened, in a sentence or two.";
  if (step === last && amending && v.reason.trim().length < 5) return "Say what you changed, and why.";
  return "";
}
const Chips = <T extends string>({ label, of, on, set }: { label: string; of: Record<T, string>; on: T[]; set: (x: T) => void }) => <fieldset className="plainset"><legend className="label">{label}</legend><div className="chipset">{(Object.keys(of) as T[]).map((k) => <label key={k}><input type="checkbox" checked={on.includes(k)} onChange={() => set(k)} /><span>{of[k]}</span></label>)}</div></fieldset>;
const Text = ({ id, label, value, set, hint, ...more }: { id: string; label: string; value: string; set: (s: string) => void; hint?: string } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "id" | "value" | "onChange">) => <div className="field"><label htmlFor={id}>{label}</label><input id={id} className="input" value={value} onChange={(e) => set(e.target.value)} autoComplete="off" {...more} />{hint && <span className="hint">{hint}</span>}</div>;
const Entry = ({ title, icon, remove, children }: { title: string; icon: ReactNode; remove: () => void; children: ReactNode }) => <section className="entrycard" aria-label={title}><header><span className="glyph">{icon}</span><h3>{title}</h3><button type="button" className="btn quiet small" onClick={remove}><X size={15} aria-hidden />Remove</button></header><div className="form">{children}</div></section>;

type Site = { id: string; name: string };
type Done = { state: "sent" | "kept" | "refused"; reference?: string; why?: string; id?: string };
/**
 * An incident in six short steps. On the field app it is written to the phone first and sent when there is signal; in the office it goes straight away.
 * The draft survives closing the page and is cleared when it is sent or the person signs out.
 */
export function IncidentForm({ person, sites, here, takesFiles, field, body, amend }: { person: string; sites: Site[]; here: string; takesFiles: boolean; field?: boolean; /** Words to start from, such as a message. */ body?: string; amend?: { id: string; title: string; body: string; details: IncidentDetails } }) {
  const store = `vardren.incident.${person}`;
  const [v, setV] = useState<Values>(() => amend ? { ...empty(""), ...amend.details, items: amend.details.items.map((i) => ({ name: i.name, quantity: String(i.quantity), price: i.pence === null ? "" : (i.pence / 100).toFixed(2), outcome: i.outcome })), title: amend.title, body: amend.body } : empty(here || (sites.length === 1 ? sites[0].id : ""), body));
  const [step, setStep] = useState(amend ? last : 0);
  const [files, setFiles] = useState<{ file: File; view: string }[]>([]);
  const [wrong, setWrong] = useState(""), [busy, setBusy] = useState(""), [done, setDone] = useState<Done | null>(null), [kept, setKept] = useState(false);
  const top = useRef<HTMLHeadingElement>(null), camera = useRef<HTMLInputElement>(null), picker = useRef<HTMLInputElement>(null);
  const shelf = () => (field ? localStorage : sessionStorage);
  useEffect(() => { if (amend || body) return; const t = setTimeout(() => { try { const old = JSON.parse(shelf().getItem(store) ?? "null"); if (old?.v && kindIds.includes(old.v.kind)) { setV((now) => ({ ...now, ...old.v })); setStep(Math.min(old.step ?? 0, last)); setKept(true); } } catch { /* no draft to go back to */ } }, 0); return () => clearTimeout(t); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [store]);
  const save = (next: Values, at: number) => { if (amend || body) return; try { shelf().setItem(store, JSON.stringify({ v: next, step: at })); } catch { /* storage is full: the form still works */ } };
  const set = (patch: Partial<Values>) => { setWrong(""); setV((old) => { const next = { ...old, ...patch }; save(next, step); return next; }); };
  const go = (to: number, now = v) => { setWrong(""); setStep(to); save(now, to); setTimeout(() => { document.getElementById("page")?.scrollTo({ top: 0 }); if (!field) window.scrollTo({ top: 0 }); top.current?.focus({ preventScroll: true }); }, 0); };
  const next = () => { const why = stop(step, v, !!amend); if (why) return setWrong(why); go(step + 1); };
  const clear = () => { shelf().removeItem(store); files.forEach((f) => URL.revokeObjectURL(f.view)); setFiles([]); setV(empty(here || (sites.length === 1 ? sites[0].id : ""))); setKept(false); go(0, empty("")); shelf().removeItem(store); };
  const add = (list: FileList | null) => { const picked = Array.from(list ?? []); setFiles((f) => [...f, ...picked.map((file) => ({ file, view: file.type.startsWith("image/") ? URL.createObjectURL(file) : "" }))]); };
  const site = sites.find((s) => s.id === v.siteId)?.name ?? (v.siteId === "none" ? "Not at a site" : ""), title = v.title.trim().length > 2 ? v.title.trim() : v.kind ? `${incidentKinds[v.kind]}${v.place.trim() ? `, ${v.place.trim()}` : ""}`.slice(0, 160) : "";

  async function send() {
    for (let i = 0; i <= last; i += 1) { const why = stop(i, v, !!amend); if (why) { go(i); return setWrong(why); } }
    setBusy(amend ? "Saving…" : "Sending…");
    const details = full(v);
    if (amend) {
      const r = await act("record.amend", { id: amend.id, title, body: v.body, details, reason: v.reason });
      setBusy(""); if (!r.ok) return setWrong(r.error); location.reload(); return;
    }
    const id = crypto.randomUUID(), input = { id, type: "incident", title, body: v.body, priority: v.priority, siteId: v.siteId === "none" ? null : v.siteId, occurredAt: (v.when ? new Date(v.when) : new Date()).toISOString(), details };
    if (field) {
      await queueAction(person, title, "record.create", input);
      for (const f of files) await queueFile(person, id, f.file, mimeOf(f.file));
      const r = await flush(person), own = r.sent.get(id);
      setBusy(""); clear();
      return setDone(own?.ok ? { state: "sent", reference: String(own.data.reference ?? "") } : own ? { state: "refused", why: own.error } : { state: "kept", why: r.stopped === "signed-out" ? "Sign in again to send it." : "It will send by itself when you have signal." });
    }
    const r = await act<{ reference: string }>("record.create", input);
    if (!r.ok) { setBusy(""); return setWrong(r.error); }
    shelf().removeItem(store);
    for (const { file } of files) {
      setBusy(`Sending ${file.name}…`);
      const f = await sendFile("evidence", id, file, { id: crypto.randomUUID(), filename: file.name || "photo.jpg", mime: mimeOf(file), size: file.size, sha256: await sha256(file) });
      if (!f.ok) { setBusy(""); return setDone({ state: "sent", reference: r.data.reference, id, why: `${file.name} did not send: ${f.error} Open the report to add it again.` }); }
    }
    location.href = `/office/records/${id}`;
  }
  if (done) return <div className={`next ${done.state === "refused" ? "alarm" : ""}`} role="status"><h2>{done.state === "sent" ? "Report sent" : done.state === "kept" ? "Saved on this phone" : "Not accepted"}</h2><p>{done.reference && <>Your reference is <span className="mono strong">{done.reference}</span>. </>}{done.why}{done.state === "refused" && " What you wrote is kept. Tap the status at the top of the screen."}</p><a className="btn" href={field ? "/field" : `/office/records/${done.id}`}>{field ? "Done" : "Open the report"}</a>{field && <button type="button" className="btn quiet" onClick={() => setDone(null)}>Report another</button>}</div>;

  const list = <K extends "people" | "vehicles" | "items">(k: K) => ({ change: (i: number, patch: Partial<Values[K][number]>) => set({ [k]: (v[k] as Values[K][number][]).map((x, n) => (n === i ? { ...x, ...patch } : x)) } as Partial<Values>), remove: (i: number) => set({ [k]: (v[k] as Values[K][number][]).filter((_, n) => n !== i) } as unknown as Partial<Values>) });
  const people = list("people"), vehicles = list("vehicles"), items = list("items"), skip = (step === 2 && !v.people.length && !v.vehicles.length) || (step === 3 && !v.items.length);
  return <form className="report" noValidate onSubmit={(e) => { e.preventDefault(); if (step === last) void send(); else next(); }}>
    <nav className="stepbar" aria-label="Steps"><ol>{steps.map((s, i) => <li key={s} className={i < step ? "past" : ""}><button type="button" disabled={i > step && !!stop(step, v, !!amend)} aria-current={i === step ? "step" : undefined} onClick={() => { if (i <= step) return go(i); for (let k = step; k < i; k += 1) { const why = stop(k, v, !!amend); if (why) { go(k); return setWrong(why); } } go(i); }}><i aria-hidden /><span>{s}</span></button></li>)}</ol><p className="small muted">Step {step + 1} of {steps.length}</p></nav>
    <div className="stack">
      <h2 ref={top} tabIndex={-1}>{step === last && amend ? "Check and save" : steps[step]}</h2>
      {step === 0 && <><div className="kinds" role="radiogroup" aria-label="What happened">{kindIds.map((k) => { const Icon = icons[k]; return <button key={k} type="button" role="radio" aria-checked={v.kind === k} onClick={() => { const n = { ...v, kind: k }; setV(n); go(amend ? last : 1, n); }}><Icon aria-hidden />{incidentKinds[k]}</button>; })}</div>{kept && <p className="note">This is your unfinished report. <button type="button" className="link" onClick={clear}>Start again</button></p>}<p className="small muted">Is someone in danger now? <a className="strong" href="tel:999">Call 999</a> first.</p></>}
      {step === 1 && <div className="form">
        {!amend && <div className="field"><label htmlFor="site">Site</label><select id="site" className="input" value={v.siteId} onChange={(e) => set({ siteId: e.target.value })}><option value="" disabled>Choose</option>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}<option value="none">Not at a site</option></select></div>}
        <Text id="place" label="Where exactly?" value={v.place} set={(place) => set({ place })} maxLength={200} placeholder="Such as the loading bay, or aisle 4" />
        {!amend && <><fieldset className="plainset"><legend className="label">When did it happen?</legend><div className="chipset"><label><input type="radio" name="when" checked={!v.when} onChange={() => set({ when: "" })} /><span>Just now</span></label><label><input type="radio" name="when" checked={!!v.when} onChange={() => set({ when: local(new Date()) })} /><span>Earlier</span></label></div></fieldset>
          {v.when && <div className="field"><label htmlFor="at">Date and time</label><input id="at" type="datetime-local" className="input" value={v.when} max={local(new Date())} onChange={(e) => set({ when: e.target.value || local(new Date()) })} /></div>}
          <fieldset className="plainset"><legend className="label">How serious is it?</legend><div className="picks">{([["normal", "Routine", "For the record"], ["high", "Serious", "A supervisor should look today"], ["critical", "Critical", "Alerts the control room now"]] as const).map(([k, l, h]) => <label key={k} className="pick"><input type="radio" name="priority" checked={v.priority === k} onChange={() => set({ priority: k })} /><span><strong>{l}</strong><small>{h}</small></span></label>)}</div></fieldset></>}
        <Chips label="Was any of this involved?" of={flags} on={v.flags} set={(x) => set({ flags: flip(v.flags, x), ...((x === "weapon" || x === "injured") && !v.flags.includes(x) && v.priority === "normal" ? { priority: "high" as const } : {}) })} />
        {!amend && v.priority === "high" && v.flags.some((f) => f === "weapon" || f === "injured") && <p className="note warnbox"><CircleAlert size={15} aria-hidden /> Marked as serious. Change it to critical if the control room needs to know now.</p>}</div>}
      {step === 2 && <><p className="muted">Describe only what you saw. Skip this if nobody was seen.</p>
        {v.people.map((p, i) => <Entry key={i} title={`Person ${i + 1}`} icon={<UserRound aria-hidden />} remove={() => people.remove(i)}><fieldset className="plainset"><legend className="label">They are a</legend><div className="chipset">{(Object.keys(personRoles) as Involved["role"][]).map((k) => <label key={k}><input type="radio" name={`role${i}`} checked={p.role === k} onChange={() => people.change(i, { role: k })} /><span>{personRoles[k]}</span></label>)}</div></fieldset>
          <div className="form two"><Text id={`name${i}`} label="Name, if you know it" value={p.name} set={(name) => people.change(i, { name })} maxLength={120} /><div className="field"><label htmlFor={`age${i}`}>About how old?</label><select id={`age${i}`} className="input" value={p.age} onChange={(e) => people.change(i, { age: e.target.value as Involved["age"] })}><option value="">Not sure</option>{Object.entries(ages).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div></div>
          {p.role === "suspect" || p.role === "other" ? <><div className="form two"><Text id={`build${i}`} label="Height, build and hair" value={p.build} set={(build) => people.change(i, { build })} maxLength={160} placeholder="Tall, slim, short dark hair" /><Text id={`clothing${i}`} label="Clothing" value={p.clothing} set={(clothing) => people.change(i, { clothing })} maxLength={300} placeholder="Red hoodie, black jeans, white trainers" /></div><Text id={`features${i}`} label="Anything that stands out" value={p.features} set={(features) => people.change(i, { features })} maxLength={300} placeholder="Tattoo, scar, glasses, bag, accent" /><label className="check"><input type="checkbox" checked={p.known} onChange={(e) => people.change(i, { known: e.target.checked })} />I have seen them here before</label></>
            : <Text id={`contact${i}`} label="How can they be reached?" value={p.contact} set={(contact) => people.change(i, { contact })} maxLength={160} hint="A phone number or email, if they agree to give one." />}</Entry>)}
        {v.vehicles.map((c, i) => <Entry key={i} title={`Vehicle ${i + 1}`} icon={<Car aria-hidden />} remove={() => vehicles.remove(i)}><div className="form two"><Text id={`plate${i}`} label="Registration" value={c.plate} set={(plate) => vehicles.change(i, { plate })} maxLength={16} style={{ textTransform: "uppercase" }} /><Text id={`looks${i}`} label="Make, model and colour" value={c.looks} set={(looks) => vehicles.change(i, { looks })} maxLength={200} placeholder="Silver Ford Focus" /></div><Text id={`note${i}`} label="What did it do?" value={c.note} set={(note) => vehicles.change(i, { note })} maxLength={300} placeholder="Left towards the main road" /></Entry>)}
        <div className="row"><button type="button" className="btn quiet" disabled={v.people.length > 19} onClick={() => set({ people: [...v.people, nobody] })}><Plus size={17} aria-hidden />Add a person</button><button type="button" className="btn quiet" disabled={v.vehicles.length > 9} onClick={() => set({ vehicles: [...v.vehicles, { plate: "", looks: "", note: "" }] })}><Plus size={17} aria-hidden />Add a vehicle</button></div></>}
      {step === 3 && <><p className="muted">Anything taken, recovered or damaged. Skip this if there was nothing.</p>
        {v.items.map((x, i) => <section key={i} className="entrycard itemrow" aria-label={`Item ${i + 1}`}><Text id={`item${i}`} label="What is it?" value={x.name} set={(name) => items.change(i, { name })} maxLength={160} /><Text id={`qty${i}`} label="How many?" value={x.quantity} set={(quantity) => items.change(i, { quantity: quantity.replace(/\D/g, "").slice(0, 4) })} inputMode="numeric" /><Text id={`price${i}`} label="Value of one (£)" value={x.price} set={(price) => items.change(i, { price })} inputMode="decimal" maxLength={10} placeholder="Not known" /><div className="field"><label htmlFor={`out${i}`}>What became of it?</label><select id={`out${i}`} className="input" value={x.outcome} onChange={(e) => items.change(i, { outcome: e.target.value as Item["outcome"] })}>{Object.entries(outcomes).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div><button type="button" className="btn quiet small" onClick={() => items.remove(i)} aria-label={`Remove item ${i + 1}`}><X size={15} aria-hidden />Remove</button></section>)}
        <div><button type="button" className="btn quiet" disabled={v.items.length > 49} onClick={() => set({ items: [...v.items, { name: "", quantity: "1", price: "", outcome: "taken" }] })}><Plus size={17} aria-hidden />Add an item</button></div></>}
      {step === 4 && <div className="form"><div className="field"><label htmlFor="body">What happened?</label><textarea id="body" className="input" maxLength={20000} value={v.body} onChange={(e) => set({ body: e.target.value })} /><span className="hint">In order, in your own words: what you saw, heard and did.</span></div>
        <Chips label="What was done?" of={actionsTaken} on={v.actions} set={(x) => set({ actions: flip(v.actions, x) })} />
        {(v.actions.includes("police") || v.actions.includes("attended") || v.policeRef) && <Text id="police" label="Police reference, if you have one" value={v.policeRef} set={(policeRef) => set({ policeRef })} maxLength={60} />}
        {takesFiles && !amend && <div className="field"><span className="label">Photos and files</span><input ref={camera} type="file" className="sr" tabIndex={-1} aria-label="Take a photo" accept="image/*" capture="environment" onChange={(e) => { add(e.target.files); e.target.value = ""; }} /><input ref={picker} type="file" id="files" className="sr" tabIndex={-1} aria-label="Add photos or files" multiple accept="image/*,video/*,audio/*,.pdf" onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
          {files.length > 0 && <ul className="shots">{files.map((f, i) => <li key={i}>{/* eslint-disable-next-line @next/next/no-img-element */}
            {f.view ? <img src={f.view} alt="" /> : <Paperclip aria-hidden />}<span className="small">{f.file.name}</span><button type="button" aria-label={`Remove ${f.file.name}`} onClick={() => { URL.revokeObjectURL(f.view); setFiles((l) => l.filter((_, n) => n !== i)); }}><X size={16} aria-hidden /></button></li>)}</ul>}
          <div className="row">{field && <button type="button" className="btn quiet" onClick={() => camera.current?.click()}><Camera size={17} aria-hidden />Take a photo</button>}<button type="button" className="btn quiet" onClick={() => picker.current?.click()}><Paperclip size={17} aria-hidden />Add files</button></div><span className="hint">Photos are not part of the saved draft. Add them just before you send.</span></div>}
        <Text id="title" label="Headline (optional)" value={v.title} set={(t) => set({ title: t })} maxLength={160} placeholder={title} hint="A few words to find it by. Do not put names here, because clients can see headlines." /></div>}
      {step === last && <><section className="panel check-over"><h3>{title}</h3><p className="muted">{[site, amend ? "" : v.when ? new Date(v.when).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "Just now", amend ? "" : { normal: "Routine", high: "Serious", critical: "Critical" }[v.priority]].filter(Boolean).join(", ")}</p><IncidentView d={full(v)} />{v.body.trim() && <p className="pre">{v.body}</p>}{files.length > 0 && <p className="small muted">{files.length} file{files.length === 1 ? "" : "s"} attached</p>}</section>
        <p className="row small">Change: {steps.slice(0, last).map((s, i) => <button key={s} type="button" className="link" onClick={() => go(i)}>{s}</button>)}</p>
        {amend && <Text id="reason" label="What did you change, and why?" value={v.reason} set={(reason) => set({ reason })} maxLength={500} hint="Kept in the history with what it said before." />}</>}
      {wrong && <p className="wrong" role="alert">{wrong}</p>}
      <div className="row between footer">{step > 0 ? <button type="button" className="btn quiet" onClick={() => go(step - 1)}>Back</button> : <span />}{(step > 0 || v.kind) && <button className={`btn ${step === last ? "yellow" : ""}`} disabled={!!busy}>{busy || (step === last ? (amend ? "Save the correction" : "Send report") : skip ? "Skip" : "Next")}</button>}</div>
      {!amend && step > 0 && <p className="small muted">Your draft is saved {field ? "on this phone" : "in this window"} as you go.</p>}
    </div></form>;
}
