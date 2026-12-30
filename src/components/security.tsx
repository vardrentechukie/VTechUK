"use client";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { post } from "@/lib/client";
import { RecoveryCodes, SetUp } from "./authenticator";
import { ActionForm } from "./form";
import { Panel } from "./ui";
import { Passkeys } from "./passkeys";

export type SecurityView = { hasPassword: boolean; passwordAt: string; temporary: boolean; appSince: string; codes: number; google: boolean; mayTurnOff: boolean; sessions: { id: string; device: string; method: string; when: string; here: boolean }[]; /** Null where passkeys are not offered. */ passkeys: { id: string; name: string; when: string }[] | null };
/** Your own sign-in: password, authenticator app, recovery codes and where you are signed in. */
export function Security({ view: v, platform = false }: { view: SecurityView; platform?: boolean }) {
  const router = useRouter(), send = <T,>(name: string, body: object = {}) => post<T>(`/api/${platform ? "platform" : "act"}/${name}`, body);
  const [setup, setSetup] = useState<{ token: string; secret: string; address: string } | null>(null), [codes, setCodes] = useState<string[] | null>(null), [wrong, setWrong] = useState<{ text: string; reauth: boolean } | null>(null), [busy, setBusy] = useState(false), [sure, setSure] = useState("");
  async function run<T>(name: string, body: object, then: (d: T) => void) { setBusy(true); setWrong(null); const r = await send<T>(name, body); setBusy(false); setSure(""); if (r.ok) then(r.data); else { setWrong({ text: r.error, reauth: r.code === "reauth" || r.status === 401 }); if (r.code === "start-again") setSetup(null); } }
  const confirm = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const code = String(new FormData(e.currentTarget).get("code")); if (setup) void run<{ recovery: string[] }>("me.app.confirm", { token: setup.token, code }, (d) => { setSetup(null); setCodes(d.recovery); router.refresh(); }); };
  const start = () => run<{ token: string; secret: string; address: string }>("me.app.start", {}, (d) => { setCodes(null); setSetup(d); });
  const problem = wrong && <p role="alert" className="wrong">{wrong.text} {wrong.reauth && <a href={`/login?${platform ? "platform=1&" : ""}next=${encodeURIComponent(location.pathname)}`}>Sign in again</a>}</p>;
  return <div className="stack" style={{ maxWidth: 620 }}>
    {v.passkeys && <Passkeys keys={v.passkeys} />}
    <Panel title="Authenticator app"><div className="stack">
      {codes ? <><RecoveryCodes codes={codes} /><div><button type="button" className="btn" onClick={() => setCodes(null)}>I have saved them</button></div></>
        : setup ? <form className="form" onSubmit={confirm}><SetUp secret={setup.secret} address={setup.address} />{problem}<div className="row"><button className="btn" disabled={busy}>{busy ? "Checking…" : "Turn it on"}</button><button type="button" className="btn quiet" onClick={() => { setSetup(null); setWrong(null); }}>Cancel</button></div></form>
        : <><p>{v.appSince ? <>On since {v.appSince}. You have <strong>{v.codes}</strong> recovery {v.codes === 1 ? "code" : "codes"} left.</> : "Off. With it on, someone who learns your password still cannot sign in."}</p>{problem}
          <div className="row"><button type="button" className={v.appSince ? "btn soft" : "btn"} disabled={busy} onClick={start}>{v.appSince ? "Move to a new phone" : "Set it up"}</button>
            {v.appSince && <button type="button" className="btn soft" disabled={busy} onClick={() => (sure === "codes" ? run<{ recovery: string[] }>("me.codes", {}, (d) => { setCodes(d.recovery); router.refresh(); }) : setSure("codes"))}>{sure === "codes" ? "Replace them now" : "New recovery codes"}</button>}
            {v.appSince && v.mayTurnOff && <button type="button" className="btn quiet" disabled={busy} onClick={() => (sure === "off" ? run("me.app.remove", {}, () => router.refresh()) : setSure("off"))}>{sure === "off" ? "Yes, turn it off" : "Turn it off"}</button>}</div>{sure === "codes" && <p className="small muted">Your old codes stop working.</p>}</>}</div></Panel>
    <Panel title="Password"><div className="stack"><p className="muted small">{v.hasPassword ? `Changed ${v.passwordAt}. ` : "You have not set one. You sign in with Google. "}You will be signed out everywhere after you change it.</p>
      <ActionForm target={{ action: "me.password", platform }} submit="Change password" go={`/login?changed=1${platform ? "&platform=1" : ""}`} fields={[...(v.hasPassword && !v.temporary ? [{ name: "current", label: "Current password", type: "password" as const, required: true }] : []), { name: "password", label: "New password", type: "password" as const, required: true, hint: "At least 12 characters. Three random words work well." }, { name: "again", label: "New password again", type: "password" as const, required: true }]} /></div></Panel>
    <Panel title="Where you are signed in" flush><ul className="list">{v.sessions.map((s) => <li key={s.id}><span><strong>{s.device || "Unknown device"}</strong>{s.here && " (this one)"}<span className="small muted" style={{ display: "block" }}>{s.when}</span></span>{!s.here && <button type="button" className="btn soft small" disabled={busy} onClick={() => run("me.sessions.end", { id: s.id }, () => router.refresh())}>Sign out</button>}</li>)}</ul>
      {v.sessions.filter((s) => !s.here).length > 1 && <div style={{ padding: "0 20px 16px" }}><button type="button" className="btn soft" disabled={busy} onClick={() => run("me.sessions.end", {}, () => router.refresh())}>Sign out everywhere else</button></div>}</Panel></div>;
}
