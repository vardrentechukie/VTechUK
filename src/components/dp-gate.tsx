"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { notAConsent, type Notice } from "@/domain/data-protection";
import { post } from "@/lib/client";

/**
 * The data protection notice, shown over everything until it is acknowledged. A modal dialog keeps focus inside it and makes the page behind
 * it inert; Escape and clicks outside do nothing. Signing out stays possible, so nobody is ever trapped.
 */
export function DpGate({ notice, to, dpiaHref }: { notice: Notice; to: "person" | "client" | "platform"; dpiaHref?: string }) {
  const box = useRef<HTMLDialogElement>(null), router = useRouter();
  const [ticked, setTicked] = useState(false), [busy, setBusy] = useState(false), [wrong, setWrong] = useState("");
  useEffect(() => {
    const d = box.current;
    if (!d) return;
    if (!d.open) d.showModal();
    const stop = (e: Event) => e.preventDefault();
    d.addEventListener("cancel", stop);
    return () => d.removeEventListener("cancel", stop);
  }, []);
  const url = to === "person" ? "/api/act/dp.acknowledge" : to === "client" ? "/api/client/dp" : "/api/platform/platform.dp.acknowledge";
  async function accept() {
    setBusy(true); setWrong("");
    const r = await post(url, { version: notice.version, confirmed: true });
    setBusy(false);
    if (!r.ok) { setWrong(r.error); return; }
    box.current?.close(); router.refresh();
  }
  return <dialog ref={box} className="dpgate" aria-labelledby="dp-title" aria-describedby="dp-summary" aria-modal="true">
    <div className="dpgate-head"><p className="small muted">Data protection notice, version {notice.version}</p><h2 id="dp-title">{notice.title}</h2><p id="dp-summary">{notice.summary}</p></div>
    <div className="dpgate-body" tabIndex={0} aria-label="The full notice">
      {notice.sections.map((s) => <section key={s.h}><h3>{s.h}</h3>{s.p.map((x, i) => <p key={i}>{x}</p>)}</section>)}
      {dpiaHref && <details><summary>About the data protection impact assessment</summary><p>Because Vardren handles vetting, health and location information, a full impact assessment (UK GDPR article 35) sets out the risks and what reduces them. <a href={dpiaHref}>Read the summary</a>.</p></details>}
    </div>
    <div className="dpgate-foot">
      <p className="small">{notAConsent}</p>
      <label className="check"><input type="checkbox" checked={ticked} onChange={(e) => setTicked(e.target.checked)} /> I have read and acknowledge this data protection notice</label>
      {wrong && <p role="alert" className="wrong">{wrong}</p>}
      <div className="row between"><button type="button" className="btn quiet small" onClick={() => void (to === "client" ? post("/api/client/close", {}) : post("/api/session", {}, "DELETE")).then(() => { window.location.href = to === "client" ? "/client" : "/login"; })}>Sign out</button>
        <button type="button" className="btn yellow" disabled={!ticked || busy} onClick={() => void accept()}>{busy ? "Saving…" : "Acknowledge and continue"}</button></div>
    </div>
  </dialog>;
}

