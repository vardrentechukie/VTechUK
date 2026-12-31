"use client";
import { useEffect, useRef, useState } from "react";
import { post, type Reply } from "@/lib/client";
import { Problem } from "./form";

function Composer({ onSend, label, hint, busy }: { onSend: (text: string) => Promise<boolean>; label: string; hint?: string; busy?: boolean }) {
  const [text, setText] = useState("");
  const go = async () => { const t = text.trim(); if (t && !busy && (await onSend(t))) setText(""); };
  return <form className="composer" onSubmit={(e) => { e.preventDefault(); void go(); }}><textarea className="input" rows={1} aria-label={label} placeholder={hint ?? label} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && matchMedia("(pointer: fine)").matches) { e.preventDefault(); void go(); } }} /><button className="btn" disabled={busy || !text.trim()}>Send</button></form>;
}
export function AskTheo({ history, ready, examples, start }: { history: { id: string; role: "user" | "theo"; body: string; sources: { label: string; href: string }[] }[]; ready: boolean; examples: string[]; /** A question asked from the office home, sent once when the page opens. */ start?: string }) {
  const [list, setList] = useState(history);
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState<Extract<Reply, { ok: false }> | null>(null);
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }); }, [list.length, busy]);
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !start || !ready) return;
    started.current = true; window.history.replaceState(null, "", location.pathname);
    void ask(start);
  });
  async function ask(question: string) {
    setBusy(true); setBad(null);
    setList((l) => [...l, { id: crypto.randomUUID(), role: "user", body: question, sources: [] }]);
    const r = await post<{ text: string; sources: { label: string; href: string }[] }>("/api/theo", { question });
    setBusy(false);
    if (!r.ok) { setBad(r); setList((l) => l.slice(0, -1)); return false; }
    setList((l) => [...l, { id: crypto.randomUUID(), role: "theo", body: r.data.text, sources: r.data.sources }]);
    return true;
  }
  return <div className="panel flush thread"><div className="log" ref={log} role="log" aria-live="polite" aria-label="Conversation with Theo" tabIndex={0}>
    {!list.length && <div className="stack"><p>Ask about records, shifts and compliance. Theo looks things up as you, so it sees only what you can, and it cannot change anything.</p>{ready && <div className="row">{examples.map((e) => <button key={e} type="button" className="btn quiet small" onClick={() => ask(e)}>{e}</button>)}</div>}</div>}
    {list.map((m) => <div key={m.id} className={`msg ${m.role === "user" ? "me" : "theo"}`}>{m.body}{m.sources.length > 0 && <div className="row small" style={{ marginTop: 8, gap: "4px 14px" }}>{m.sources.map((s) => <a key={s.href} href={s.href}>{s.label}</a>)}</div>}</div>)}{busy && <p className="muted">Theo is looking…</p>}
  </div>{bad && <div style={{ padding: "0 16px 8px" }}><Problem reply={bad} /></div>}{ready ? <Composer label="Ask Theo" busy={busy} onSend={ask} /> : <p className="note" style={{ margin: 14 }}>Theo is not switched on for this installation yet.</p>}</div>;
}
