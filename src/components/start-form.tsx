"use client";
import { useState } from "react";
import { post, type Reply } from "@/lib/client";
import { collect, Field, Problem, type FieldSpec } from "./form";
const fields: FieldSpec[] = [{ name: "company", label: "Company", required: true }, { name: "officers", label: "How many officers?", type: "number", required: true }, { name: "name", label: "Your name", required: true }, { name: "email", label: "Work email", type: "email", required: true }, { name: "phone", label: "Phone" }, { name: "message", label: "What do you use now, and what is the biggest headache?", type: "long" }];
export function StartForm({ privacyPublished }: { privacyPublished: boolean }) {
  const [busy, setBusy] = useState(false), [bad, setBad] = useState<Extract<Reply, { ok: false }> | null>(null), [done, setDone] = useState(false);
  if (done) return <div className="panel stack" role="status"><h2>Thank you</h2><p>We have your details and will be in touch to set you up.</p></div>;
  return <form className="panel form two" onSubmit={async (e) => { e.preventDefault(); const f = e.currentTarget; setBusy(true); setBad(null); const r = await post("/api/signup", { ...collect(f, fields), website: String(new FormData(f).get("website") ?? "") }); setBusy(false); if (r.ok) setDone(true); else setBad(r); }}>
    {fields.map((f) => <Field key={f.name} spec={f} values={{}} issue={bad?.issues?.find((i) => i.path === f.name)?.message} />)}<div hidden><label>Leave this empty<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
    <p className="wide small muted">Every field is needed except the ones marked optional. We use your details to reply to you.{privacyPublished ? <> See the <a href="/privacy">privacy notice</a>.</> : null}</p><div className="wide row"><button className="btn" disabled={busy}>{busy ? "Sending…" : "Ask for an account"}</button></div>{bad && !bad.issues && <div className="wide"><Problem reply={bad} /></div>}</form>;
}
