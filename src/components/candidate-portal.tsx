"use client";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { mimeOf, post, sha256 } from "@/lib/client";

/**
 * The page a person being vetted fills in on their phone. Everything saves as they go, so they can stop and come back with the same link.
 * It only shows what they gave and what is still needed, never what the office wrote about them.
 */
type Row = Record<string, string | boolean | null>;
export type PortalData = {
  company: string; first: string; details: Record<string, string>; declared: Record<string, string>; submitted: string | null;
  needs: { documents: string[]; historyYears: number; addressYears: number; references: number; licence: string };
  steps: { id: string; label: string; done: boolean; next: string; detail: string }[];
  referees: { id: string; name: string; organisation: string; status: string }[];
  files: { id: string; type: string; filename: string; status: string; note: string }[];
  addresses: Row[]; history: Row[]; messages: { from_candidate: boolean; body: string; created_at: string }[]; historyKinds: readonly string[];
};
const d = (s: unknown) => (s ? new Date(String(s)).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "now");
const fileWords: Record<string, string> = { checking: "Being checked", clean: "Received", accepted: "Accepted", rejected: "Sent back", blocked: "Could not be accepted", failed: "Did not arrive" };

function useSend(token: string) {
  const router = useRouter(), [busy, setBusy] = useState(""), [wrong, setWrong] = useState<Record<string, string>>({});
  const send = async (key: string, action: string, data: object = {}) => {
    setBusy(key); setWrong((w) => ({ ...w, [key]: "" }));
    const r = await post("/api/vetting", { token, action, data });
    setBusy("");
    if (!r.ok) { setWrong((w) => ({ ...w, [key]: r.error })); return false; }
    router.refresh(); return true;
  };
  return { busy, wrong, send };
}
const values = (e: FormEvent<HTMLFormElement>) => Object.fromEntries(new FormData(e.currentTarget).entries()) as Record<string, string>;
function Section({ title, done, children, id }: { title: string; done?: boolean; children: ReactNode; id: string }) {
  return <section className="panel" id={id} style={{ padding: 20 }}><h2 style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center" }}>{title}{done !== undefined && <span className={`state ${done ? "good" : "warn"}`}>{done ? "Done" : "To do"}</span>}</h2><div className="stack" style={{ marginTop: 12 }}>{children}</div></section>;
}
const F = ({ id, label, children }: { id: string; label: string; children: ReactNode }) => <div className="field" style={{ flex: 1, minWidth: 140 }}><label htmlFor={id}>{label}</label>{children}</div>;

export function CandidatePortal({ token, data }: { token: string; data: PortalData }) {
  const { busy, wrong, send } = useSend(token), step = (id: string) => data.steps.find((s) => s.id === id);
  const fileInput = useRef<HTMLInputElement>(null), [docType, setDocType] = useState(data.needs.documents[0] ?? "Identity document"), [upload, setUpload] = useState<{ text: string; bad?: boolean } | null>(null);
  const router = useRouter();
  async function pick(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) { setUpload({ text: "That file is over 15 MB. Take a smaller photo.", bad: true }); return; }
    setUpload({ text: `Sending ${file.name}` });
    const meta = { id: crypto.randomUUID(), filename: file.name, mime: mimeOf(file), size: file.size, sha256: await sha256(file), docType };
    const begun = await post<{ upload?: { url: string; headers: Record<string, string> } }>("/api/vetting", { token, action: "file.begin", data: meta });
    if (!begun.ok) { setUpload({ text: begun.error, bad: true }); return; }
    if (begun.data.upload) {
      const local = begun.data.upload.url.startsWith("/");
      const put = await fetch(begun.data.upload.url, { method: "PUT", headers: { ...begun.data.upload.headers, ...(local ? { "x-vetting-token": token } : {}) }, body: file }).catch(() => null);
      if (!put || (!put.ok && put.status !== 412)) { setUpload({ text: "The file did not send. Try again.", bad: true }); return; }
    }
    const done = await post<{ status: string }>("/api/vetting", { token, action: "file.done", data: { id: meta.id } });
    setUpload(done.ok ? { text: `${file.name} arrived. We check every file for viruses before anyone opens it.` } : { text: done.error, bad: true });
    if (fileInput.current) fileInput.current.value = "";
    router.refresh();
  }
  const todo = data.steps.filter((s) => !s.done);
  return <div className="stack">
    <section className="panel" style={{ padding: 20 }}><h2>{todo.length ? `${todo.length} thing${todo.length === 1 ? "" : "s"} still to do` : "You have given everything we asked for"}</h2>
      <ul className="checklist" style={{ marginTop: 12 }}>{data.steps.map((s) => <li key={s.id} className={s.done ? "done" : "todo"}><span>{s.label}</span><span className="small muted">{s.done ? "Done" : s.next}</span></li>)}</ul>
      <p className="small muted" style={{ marginTop: 12 }}>Everything saves as you go. You can close this page and come back with the same link.</p></section>

    <Section id="details" title="Your details" done={!!data.details.legalName}>
      <form className="form" onSubmit={async (e) => { e.preventDefault(); await send("details", "details", values(e)); }}>
        <F id="ln" label="Full name, as on your passport or licence"><input id="ln" name="legalName" className="input" required minLength={2} maxLength={120} defaultValue={data.details.legalName ?? ""} autoComplete="name" /></F>
        <F id="on" label="Any other names you have used (optional)"><input id="on" name="otherNames" className="input" maxLength={200} defaultValue={data.details.otherNames ?? ""} /></F>
        <div className="row" style={{ gap: 12 }}><F id="dob" label="Date of birth"><input id="dob" name="dateOfBirth" type="date" className="input" required defaultValue={data.details.dateOfBirth ?? ""} autoComplete="bday" /></F><F id="ph" label="Mobile number"><input id="ph" name="phone" className="input" maxLength={30} defaultValue={data.details.phone ?? ""} autoComplete="tel" /></F></div>
        {wrong.details && <p role="alert" className="wrong">{wrong.details}</p>}<button className="btn" disabled={busy === "details"}>{busy === "details" ? "Saving…" : "Save"}</button></form></Section>

    <Section id="addresses" title={`Where you have lived: the last ${data.needs.addressYears} years`} done={step("address")?.done}>
      <p className="small">Start with where you live now. Include every address, with no gaps of more than a month.{step("address") && !step("address")!.done ? ` ${step("address")!.detail}.` : ""}</p>
      {data.addresses.length > 0 && <ul className="list">{data.addresses.map((a) => <li key={String(a.id)}><span>{String(a.address)}{a.postcode ? `, ${a.postcode}` : ""}<span className="small muted" style={{ display: "block" }}>{d(a.from)} to {d(a.to)}</span></span>{!a.checked && <button type="button" className="btn quiet small" disabled={!!busy} onClick={() => send("addr", "address.remove", { id: a.id })}>Remove</button>}</li>)}</ul>}
      <details open={!data.addresses.length}><summary>Add an address</summary><form className="form" style={{ marginTop: 10 }} onSubmit={async (e) => { e.preventDefault(); const f = e.currentTarget; if (await send("addr", "address.add", values(e))) f.reset(); }}>
        <F id="ad" label="Address"><input id="ad" name="address" className="input" required minLength={3} maxLength={300} autoComplete="street-address" /></F><F id="pc" label="Postcode"><input id="pc" name="postcode" className="input" maxLength={12} autoComplete="postal-code" /></F>
        <div className="row" style={{ gap: 12 }}><F id="af" label="Moved in"><input id="af" name="from" type="date" className="input" required /></F><F id="at" label="Moved out (empty if you live there now)"><input id="at" name="to" type="date" className="input" /></F></div>
        {wrong.addr && <p role="alert" className="wrong">{wrong.addr}</p>}<button className="btn" disabled={busy === "addr"}>Add address</button></form></details></Section>

    <Section id="history" title={`What you have been doing: the last ${data.needs.historyYears} years`} done={step("employment")?.done}>
      <p className="small">Jobs, self-employment, education, time out of work, travel or caring for someone. Every month needs to be covered: gaps of more than a month are asked about. We check each entry, usually with the employer.</p>
      {data.history.length > 0 && <ul className="list">{data.history.map((h) => <li key={String(h.id)}><span><strong>{String(h.activity)}</strong>: {String(h.detail)}<span className="small muted" style={{ display: "block" }}>{d(h.from)} to {d(h.to)}</span></span>{!h.checked && <button type="button" className="btn quiet small" disabled={!!busy} onClick={() => send("hist", "history.remove", { id: h.id })}>Remove</button>}</li>)}</ul>}
      <details open={!data.history.length}><summary>Add something</summary><form className="form" style={{ marginTop: 10 }} onSubmit={async (e) => { e.preventDefault(); const f = e.currentTarget; if (await send("hist", "history.add", values(e))) f.reset(); }}>
        <F id="hk" label="What"><select id="hk" name="activity" className="input" required>{data.historyKinds.map((k) => <option key={k}>{k}</option>)}</select></F>
        <F id="hd" label="Who with, or what you were doing"><input id="hd" name="detail" className="input" required minLength={2} maxLength={300} placeholder="For example: Northgate Security, static guard" /></F>
        <div className="row" style={{ gap: 12 }}><F id="hf" label="From"><input id="hf" name="from" type="date" className="input" required /></F><F id="ht" label="Until (today if still doing it)"><input id="ht" name="to" type="date" className="input" required /></F></div>
        {wrong.hist && <p role="alert" className="wrong">{wrong.hist}</p>}<button className="btn" disabled={busy === "hist"}>Add</button></form></details></Section>

    <Section id="referees" title="Referees" done={step("references")?.done}>
      <p className="small">We need {data.needs.references} referee{data.needs.references === 1 ? "" : "s"}, ideally your recent employers. We email each one a short form as soon as you add them. Please tell them to expect it.</p>
      {data.referees.length > 0 && <ul className="list">{data.referees.map((r) => <li key={r.id}><span><strong>{r.name}</strong>{r.organisation && <span className="small muted" style={{ display: "block" }}>{r.organisation}</span>}</span><span className={`state ${["received", "checked"].includes(r.status) ? "good" : r.status === "failed" ? "bad" : "warn"}`}>{({ to_request: "Not asked yet", requested: "Asked", received: "Answered", checked: "Answered", failed: "Could not reach them" } as Record<string, string>)[r.status] ?? r.status}</span></li>)}</ul>}
      {data.referees.length < 6 && <details open={!data.referees.length}><summary>Add a referee</summary><form className="form" style={{ marginTop: 10 }} onSubmit={async (e) => { e.preventDefault(); const f = e.currentTarget; if (await send("ref", "referee.add", values(e))) f.reset(); }}>
        <div className="row" style={{ gap: 12 }}><F id="rn" label="Their name"><input id="rn" name="name" className="input" required minLength={2} maxLength={120} /></F><F id="re" label="Their email address"><input id="re" name="email" type="email" className="input" required /></F></div>
        <div className="row" style={{ gap: 12 }}><F id="ro" label="Company"><input id="ro" name="organisation" className="input" maxLength={120} /></F><F id="rr" label="How they know you"><input id="rr" name="relationship" className="input" maxLength={120} placeholder="For example: my manager" /></F></div>
        <div className="row" style={{ gap: 12 }}><F id="rf" label="You worked there from"><input id="rf" name="from" type="date" className="input" /></F><F id="rt" label="Until"><input id="rt" name="to" type="date" className="input" /></F></div>
        {wrong.ref && <p role="alert" className="wrong">{wrong.ref}</p>}<button className="btn" disabled={busy === "ref"}>Add and send the request</button></form></details>}</Section>

    <Section id="documents" title="Documents" done={step("documents")?.done}>
      <p className="small">A clear photo or a PDF, up to 15 MB. We need: {data.needs.documents.join(", ") || "nothing specific"}.{data.needs.licence && data.needs.licence !== "none" ? ` Your role needs an ${data.needs.licence} licence: send a photo of your licence card.` : ""} For right to work, a Home Office share code result is best: get it at GOV.UK "Prove your right to work".</p>
      {data.files.length > 0 && <ul className="list">{data.files.map((f) => <li key={f.id} style={{ display: "block" }}><p><strong>{f.type}</strong> <span className="small muted">{f.filename}</span> <span className={`state ${f.status === "accepted" ? "good" : ["rejected", "blocked", "failed"].includes(f.status) ? "bad" : "warn"}`}>{fileWords[f.status] ?? f.status}</span></p>{f.note && <p className="small">What is wrong: {f.note}. Please send it again.</p>}</li>)}</ul>}
      <div className="row"><label className="sr" htmlFor="dt">Kind of document</label><select id="dt" className="input" style={{ width: "auto" }} value={docType} onChange={(e) => setDocType(e.target.value)}>{[...new Set([...data.needs.documents, "Identity document", "Right-to-work evidence", "Proof of address", "SIA licence", "Training certificate", "Other"])].map((t) => <option key={t}>{t}</option>)}</select>
        <input ref={fileInput} type="file" className="sr" tabIndex={-1} aria-label="Choose a photo or PDF" accept="image/jpeg,image/png,image/webp,application/pdf" capture="environment" onChange={(e) => pick(e.target.files)} />
        <button type="button" className="btn" disabled={!!upload && upload.text.startsWith("Sending")} onClick={() => fileInput.current?.click()}>Take a photo or choose a file</button></div>
      {upload && <p role="status" className={upload.bad ? "wrong" : "small"}>{upload.text}</p>}</Section>

    <Section id="declaration" title="Declaration" done={!!data.declared.signedAs}>
      {data.declared.signedAs ? <p>Signed as {data.declared.signedAs} on {d(data.declared.at)}.</p> : <form className="form" onSubmit={async (e) => { e.preventDefault(); const v = new FormData(e.currentTarget); await send("dec", "declare", { signedAs: v.get("signedAs"), truthful: v.get("truthful") === "on", consent: v.get("consent") === "on" }); }}>
        <label className="check"><input type="checkbox" name="truthful" required /><span>What I have given is true and complete. I understand that leaving something out, or giving false information, may mean I am not offered work or lose it.</span></label>
        <label className="check"><input type="checkbox" name="consent" required /><span>I agree to {data.company} checking what I have given, including contacting my referees and past employers, to screen me for this job. How they use my information is in their privacy notice.</span></label>
        <F id="sg" label="Type your full name to sign"><input id="sg" name="signedAs" className="input" required minLength={3} maxLength={120} /></F>
        {wrong.dec && <p role="alert" className="wrong">{wrong.dec}</p>}<button className="btn" disabled={busy === "dec"}>Sign</button></form>}</Section>

    <Section id="questions" title="Questions">
      {data.messages.length > 0 && <ul className="stack" style={{ gap: 10 }}>{data.messages.map((m, i) => <li key={i} className={m.from_candidate ? "" : "note"}><p className="pre">{m.body}</p><p className="small muted">{m.from_candidate ? "You" : data.company}, {d(m.created_at)}</p></li>)}</ul>}
      <form className="form" onSubmit={async (e) => { e.preventDefault(); const f = e.currentTarget; if (await send("msg", "message", values(e))) f.reset(); }}><F id="q" label="Ask the vetting team something"><textarea id="q" name="body" className="input" required maxLength={2000} /></F>{wrong.msg && <p role="alert" className="wrong">{wrong.msg}</p>}<button className="btn quiet" disabled={busy === "msg"}>Send</button></form></Section>

    <section className="panel" style={{ padding: 20 }}>{data.submitted ? <p><strong>You told us you have finished.</strong> Thank you. We will be in touch if we need anything else. You can still add things here.</p> : <><p>When you have given everything you can, let us know. You can still add things afterwards.</p>{wrong.sub && <p role="alert" className="wrong">{wrong.sub}</p>}<button type="button" className="btn wide-btn" style={{ marginTop: 12 }} disabled={busy === "sub" || !data.declared.signedAs} onClick={() => send("sub", "submit")}>{data.declared.signedAs ? "I have finished" : "Sign the declaration first"}</button></>}</section>
  </div>;
}
