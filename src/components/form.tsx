"use client";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { post, type Reply } from "@/lib/client";

export type Option = { value: string; label: string };
export type FieldSpec = {
  name: string; label: string; type?: "text" | "long" | "date" | "time" | "number" | "select" | "check" | "checks" | "email" | "money" | "password"; required?: boolean; options?: readonly Option[]; hint?: string;
  value?: string | boolean | readonly string[]; wide?: boolean; placeholder?: string; /** Shown only while another field has this value. */ when?: { name: string; is: string };
};
type Once = { label: string; from: string };
export type ActionTarget = { action: string; platform?: boolean };
const address = (t: ActionTarget) => `/api/${t.platform ? "platform" : "act"}/${t.action}`;

function put(target: Record<string, unknown>, path: string, value: unknown) {
  const [head, ...rest] = path.split(".");
  if (rest.length) put((target[head] ??= {}) as Record<string, unknown>, rest.join("."), value);
  else target[head] = value;
}
export function Problem({ reply }: { reply: Extract<Reply, { ok: false }> | null }) {
  const path = usePathname();
  if (!reply) return null;
  return <p className="wrong" role="alert">{reply.error} {(reply.code === "reauth" || reply.status === 401) && <a href={`/login?next=${encodeURIComponent(path)}`}>Sign in again</a>}</p>;
}
/** A link or code that is shown once and never again. */
export function ShownOnce({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return <div className="note good stack" style={{ gap: 8 }} role="status"><p><strong>{label}</strong> Copy it now. It will not be shown again.</p>
    <div className="once"><input className="input mono" readOnly value={value} aria-label={label} onFocus={(e) => e.target.select()} /><button type="button" className="btn small" onClick={() => navigator.clipboard.writeText(value).then(() => setCopied(true), () => undefined)}>{copied ? "Copied" : "Copy"}</button></div></div>;
}

export function Field({ spec, issue, values }: { spec: FieldSpec; issue?: string; values: Record<string, string> }) {
  const id = useId();
  if (spec.when && values[spec.when.name] !== spec.when.is) return null;
  const common = { id, name: spec.name, required: spec.required, "aria-invalid": issue ? true : undefined, "aria-describedby": spec.hint || issue ? `${id}-h` : undefined, className: "input", placeholder: spec.placeholder };
  const below = (spec.hint || issue) && <span id={`${id}-h`} className={issue ? "wrong" : "hint"}>{issue ?? spec.hint}</span>;
  const text = typeof spec.value === "string" ? spec.value : "";
  if (spec.type === "check") return <div className={`field ${spec.wide ? "wide" : ""}`}><label className="check" style={{ fontWeight: 400 }}><input type="checkbox" name={spec.name} defaultChecked={spec.value === true} aria-describedby={common["aria-describedby"]} /><span>{spec.label}</span></label>{below}</div>;
  if (spec.type === "checks") return <fieldset className="field wide" style={{ border: 0, padding: 0, margin: 0 }}><legend className="label" style={{ padding: 0, marginBottom: 4 }}>{spec.label}</legend>
    <div className="row" style={{ gap: "4px 20px" }}>{spec.options?.map((o) => <label key={o.value} className="check"><input type="checkbox" name={spec.name} value={o.value} defaultChecked={Array.isArray(spec.value) && spec.value.includes(o.value)} /><span>{o.label}</span></label>)}{!spec.options?.length && <span className="muted">None yet</span>}</div>{below}</fieldset>;
  return <div className={`field ${spec.wide || spec.type === "long" ? "wide" : ""}`}><label htmlFor={id}>{spec.label}{!spec.required && spec.type !== "select" && <span className="muted" style={{ fontWeight: 400 }}> (optional)</span>}</label>
    {spec.type === "long" ? <textarea {...common} defaultValue={text} maxLength={20000} />
      : spec.type === "select" ? <select {...common} defaultValue={text}>{!spec.options?.some((o) => o.value === "") && !text && <option value="" disabled={spec.required}>Choose</option>}{spec.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
      : <input {...common} defaultValue={text} type={spec.type === "money" ? "text" : spec.type ?? "text"} inputMode={spec.type === "money" || spec.type === "number" ? "decimal" : undefined} step={spec.type === "number" ? "any" : undefined} autoComplete={spec.type === "password" ? "new-password" : "off"} />}
    {below}</div>;
}

/** Turns a form into the nested input an action expects. */
export function collect(form: HTMLFormElement, fields: readonly FieldSpec[]): Record<string, unknown> {
  const data = new FormData(form), out: Record<string, unknown> = {};
  for (const f of fields) {
    if (f.type === "check") put(out, f.name, data.get(f.name) === "on");
    else if (f.type === "checks") put(out, f.name, data.getAll(f.name).map(String));
    else if (data.has(f.name)) put(out, f.name, String(data.get(f.name)));
  }
  return out;
}

export function ActionForm({ target, fields, extra, submit, go, once, newId, two, children, tone = "", saved = "Saved" }: {
  target: ActionTarget; fields: readonly FieldSpec[]; extra?: Record<string, unknown>; submit: string; /** Where to go afterwards. {id} is filled from the reply. */ go?: string; once?: Once; newId?: boolean; two?: boolean; children?: ReactNode; tone?: string; saved?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState<Extract<Reply, { ok: false }> | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f.name, typeof f.value === "string" ? f.value : ""])));
  const made = useRef<string | null>(null);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true); setBad(null); setDone(false);
    // The same id is used if this is sent again after a dropped connection.
    if (newId) made.current ??= crypto.randomUUID();
    const reply = await post(address(target), { ...collect(form, fields), ...extra, ...(newId ? { id: made.current } : {}) });
    setBusy(false);
    if (!reply.ok) return setBad(reply);
    made.current = null;
    if (once) setShown(once.from === "link" ? new URL(String(reply.data.link), location.origin).href : String(reply.data[once.from]));
    form.reset(); setDone(true);
    if (go) router.push(go.replace("{id}", String(reply.data.id ?? "")));
    router.refresh();
  }
  const known = new Set(fields.map((f) => f.name));
  return <form className={`form ${two ? "two" : ""}`} onSubmit={send} onChange={(e) => { const t = e.target as unknown as HTMLInputElement; if (t.name) setValues((v) => ({ ...v, [t.name]: t.value })); setDone(false); }}>
    {fields.map((f) => <Field key={f.name} spec={f} values={values} issue={bad?.issues?.find((i) => i.path === f.name || `data.${i.path}` === f.name)?.message} />)}
    {children}
    <div className="wide row"><button className={`btn ${tone}`} disabled={busy}>{busy ? "Saving…" : submit}</button>{done && !go && !once && <span role="status" className="muted">{saved}</span>}</div>
    {bad && !bad.issues?.some((i) => known.has(i.path) || known.has(`data.${i.path}`)) && <div className="wide"><Problem reply={bad} /></div>}
    {shown && once && <div className="wide"><ShownOnce label={once.label} value={shown} /></div>}
  </form>;
}

/** One change on one button. With `confirm`, a dialog says what will happen first; with `ask`, it also collects a reason. */
export function ActButton({ target, input, label, tone = "", confirm, ask, once, go, title }: { target: ActionTarget; input: Record<string, unknown>; label: string; tone?: string; confirm?: string; ask?: { name: string; label: string; optional?: boolean }; once?: Once; go?: string; title?: string }) {
  const router = useRouter();
  const box = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState<Extract<Reply, { ok: false }> | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const id = useId();
  const asks = Boolean(confirm || ask);
  async function send(extra: Record<string, unknown> = {}) {
    setBusy(true); setBad(null);
    const reply = await post(address(target), { ...input, ...extra });
    setBusy(false);
    if (!reply.ok) return setBad(reply);
    if (once && reply.data[once.from]) setShown(once.from === "link" ? new URL(String(reply.data.link), location.origin).href : String(reply.data[once.from]));
    else box.current?.close();
    if (go) router.push(go);
    router.refresh();
  }
  return <>
    <button type="button" className={`btn ${tone}`} disabled={busy} onClick={() => (asks ? (setBad(null), box.current?.showModal()) : void send())}>{label}</button>
    {!asks && <Problem reply={bad} />}
    {asks && <dialog ref={box} aria-labelledby={id}><form className="form" onSubmit={(e) => { e.preventDefault(); void send(ask ? { [ask.name]: String(new FormData(e.currentTarget).get(ask.name) ?? "") } : {}); }}>
      <div><h2 id={id}>{title ?? label}</h2>{confirm && <p>{confirm}</p>}</div>
      {ask && !shown && <Field spec={{ name: ask.name, label: ask.label, type: "long", required: !ask.optional }} values={{}} />}
      <Problem reply={bad} />
      {shown && once ? <><ShownOnce label={once.label} value={shown} /><div><button type="button" className="btn" onClick={() => { box.current?.close(); setShown(null); }}>Done</button></div></>
        : <div className="row"><button className={`btn ${tone.replace(/quiet|small/g, "")}`} disabled={busy}>{busy ? "Working…" : label}</button><button type="button" className="btn quiet" onClick={() => box.current?.close()}>Cancel</button></div>}
    </form></dialog>}
  </>;
}

/** Keeps the time left on screen correct without asking the server. */
export function Countdown({ to, className = "timer", since = false }: { to: string; className?: string; /** Counts up from when something was raised. */ since?: boolean }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => { const tick = () => setNow(Date.now()); const first = setTimeout(tick, 0); const t = setInterval(tick, 1000); return () => { clearTimeout(first); clearInterval(t); }; }, []);
  if (now === null) return <span className={className} aria-hidden>--:--</span>;
  const left = Math.round((Date.parse(to) - now) / 1000), s = Math.abs(left);
  const text = `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ""}${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  return <span className={className} role="timer" aria-label={since ? `Raised ${Math.floor(s / 60)} minutes ago` : left < 0 ? `Late by ${Math.floor(s / 60)} minutes` : `${Math.floor(s / 60)} minutes left`}>{left < 0 && !since ? "+" : ""}{text}</span>;
}
