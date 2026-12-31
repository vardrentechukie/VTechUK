"use client";
import { Check, CheckCheck, FileText, Loader2, Paperclip, SendHorizontal, ShieldAlert, ShieldX, Undo2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { act, mimeOf, sendFile, sha256, type Reply } from "@/lib/client";
import { Problem } from "./form";

export type Msg = { id: string; body: string; when: string; day: string; author_id: string | null; author: string; from_client: boolean; kind: "text" | "announcement" | "emergency" | "system"; needs_ack: boolean; acked: boolean; withdrawn: boolean;
  files: { id: string; filename: string; mime: string; size_bytes: number; status: string; mine: boolean }[]; receipt?: { state: "sent" | "delivered" | "read"; read: number; of: number } };
type Picked = { id: string; name: string; state: "sending" | "checking" | "clean" | "stopped"; why?: string };

const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const fileState = { uploading: "Sending", checking: "Being virus checked", clean: "", blocked: "Stopped by the virus check", failed: "Could not be sent" } as Record<string, string>;

function Receipt({ r, direct }: { r: NonNullable<Msg["receipt"]>; direct: boolean }) {
  const label = r.state === "read" ? (direct ? "Read" : "Read by everyone") : r.state === "delivered" ? (direct ? "Delivered" : r.read ? `Read by ${r.read} of ${r.of}` : "Delivered") : "Sent";
  return <span className={`receipt-tick ${r.state}`} title={label}>{r.state === "sent" ? <Check aria-hidden /> : <CheckCheck aria-hidden />}<span>{label}</span></span>;
}

/**
 * A conversation. Messages you send carry their status (sent, delivered, read); announcements that must be acknowledged carry a button
 * until you do; files show only once the virus check has passed them. Withdrawing a message hides it here and keeps it for the audit trail.
 */
export function Conversation({ channel, me, messages, canPost, direct, staff, ackable, record }: { channel: string; me: string; messages: Msg[]; canPost: boolean; direct: boolean; /** Not an officer: can ask for acknowledgement and make records. */ staff: boolean; /** The composer offers "ask everyone to acknowledge". */ ackable: boolean; record: boolean }) {
  const router = useRouter();
  const log = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [files, setFiles] = useState<Picked[]>([]);
  const [needsAck, setNeedsAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState<Extract<Reply, { ok: false }> | null>(null);
  const pending = useRef<{ key: string; id: string } | null>(null);
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }); }, [messages.length]);

  async function attach(list: FileList | null) {
    for (const file of list ? Array.from(list) : []) {
      const id = crypto.randomUUID();
      setFiles((f) => [...f, { id, name: file.name, state: "sending" }]);
      const meta = { id, filename: file.name.slice(0, 200), mime: mimeOf(file), size: file.size, sha256: await sha256(file) };
      const r = await sendFile("attachment", channel, file, meta);
      const status = r.ok ? String((r.data as { status?: string }).status ?? "checking") : "stopped";
      setFiles((f) => f.map((x) => (x.id === id ? { ...x, state: status === "clean" ? "clean" : status === "checking" ? "checking" : "stopped", why: r.ok ? undefined : r.error } : x)));
    }
    if (picker.current) picker.current.value = "";
  }
  const ready = files.filter((f) => f.state === "clean" || f.state === "checking");
  const sending = files.some((f) => f.state === "sending");
  async function send() {
    const body = text.trim();
    if ((!body && !ready.length) || busy || sending) return;
    const key = `${body}|${ready.map((f) => f.id).join()}|${needsAck}`;
    if (pending.current?.key !== key) pending.current = { key, id: crypto.randomUUID() };
    setBusy(true);
    const r = await act("chat.send", { id: pending.current.id, channelId: channel, body, files: ready.map((f) => f.id), needsAck });
    setBusy(false);
    setBad(r.ok ? null : r);
    if (r.ok) { pending.current = null; setText(""); setFiles([]); setNeedsAck(false); router.refresh(); }
  }
  const run = async (name: string, input: unknown, ask?: string) => { if (ask && !confirm(ask)) return; const r = await act(name, input); setBad(r.ok ? null : r); if (r.ok) router.refresh(); };

  return <div className="panel flush thread convo-thread">
    <div className="log" ref={log} role="log" aria-label="Messages" tabIndex={0}>
      {!messages.length && <p className="muted convo-empty">No messages yet. Say hello.</p>}
      {messages.map((m, i) => {
        const mine = m.author_id === me, first = i === 0 || messages[i - 1].author_id !== m.author_id || messages[i - 1].day !== m.day || messages[i - 1].kind === "system";
        const newDay = i === 0 || messages[i - 1].day !== m.day;
        return <div key={m.id} className="msg-wrap" style={{ display: "contents" }}>
          {newDay && <div className="day-line"><span>{m.day}</span></div>}
          {m.kind === "system" ? <div className="msg system" role={/emergency/i.test(m.body) ? "alert" : undefined}><ShieldAlert aria-hidden />{m.body}<small>{m.when}</small></div> : <>
            {first && <div className={`msg-who ${mine ? "me" : ""}`}>{mine ? "You" : m.author}{m.from_client && <span className="chip tiny">Client</span>} · {m.when}</div>}
            <div className={`msg ${mine ? "me" : ""} ${m.needs_ack ? "must" : ""} ${m.withdrawn ? "gone" : ""}`}>
              {m.withdrawn ? <em>Message withdrawn</em> : <>
                {m.needs_ack && <span className="msg-flag">Please read and acknowledge</span>}
                {m.files.length === 0 || !/^Sent (a file|\d+ files)$/.test(m.body) ? <span className="msg-body">{m.body}</span> : null}
                {m.files.length > 0 && <ul className="msg-files">{m.files.map((f) => <li key={f.id}>{f.status === "clean" ? <a href={`/api/files/chat/${f.id}`} target="_blank" rel="noopener">{f.mime.startsWith("image/") ? <img src={`/api/files/chat/${f.id}`} alt={f.filename} loading="lazy" /> : <FileText aria-hidden />}<span>{f.filename}<small>{size(f.size_bytes)}</small></span></a>
                  : <span className={`file-wait ${f.status}`}>{f.status === "blocked" || f.status === "failed" ? <ShieldX aria-hidden /> : <Loader2 aria-hidden className="spin" />}<span>{f.filename}<small>{fileState[f.status]}</small></span></span>}</li>)}</ul>}
              </>}
            </div>
            <div className={`msg-under ${mine ? "me" : ""}`}>
              {mine && m.receipt && !m.withdrawn && <Receipt r={m.receipt} direct={direct} />}
              {m.needs_ack && !mine && !m.withdrawn && (m.acked ? <span className="acked"><CheckCheck aria-hidden />You acknowledged this</span> : <button type="button" className="btn yellow small" onClick={() => run("chat.ack", { messageId: m.id })}>I have read and understood this</button>)}
              {mine && !m.withdrawn && m.kind !== "emergency" && <button type="button" className="linkish" onClick={() => run("chat.withdraw", { messageId: m.id }, "Withdraw this message? People will see that a message was withdrawn. The original is kept for the company's records.")}><Undo2 aria-hidden />Withdraw</button>}
              {record && staff && !mine && !m.withdrawn && <a className="linkish" href={`/office/records/new?message=${m.id}`}>Make a record</a>}
            </div>
          </>}
        </div>;
      })}
    </div>
    {bad && <div style={{ padding: "0 16px 8px" }}><Problem reply={bad} /></div>}
    {canPost ? <form className="composer convo-composer" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      {files.length > 0 && <ul className="picked">{files.map((f) => <li key={f.id} className={f.state}>{f.state === "sending" || f.state === "checking" ? <Loader2 aria-hidden className="spin" /> : f.state === "stopped" ? <ShieldX aria-hidden /> : <Check aria-hidden />}<span>{f.name}<small>{f.state === "sending" ? "Sending" : f.state === "checking" ? "Being virus checked; you can send it now" : f.state === "stopped" ? f.why ?? "Not sent" : "Checked and ready"}</small></span><button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles((x) => x.filter((y) => y.id !== f.id))}><X aria-hidden /></button></li>)}</ul>}
      {ackable && <label className="ask-ack"><input type="checkbox" checked={needsAck} onChange={(e) => setNeedsAck(e.target.checked)} /> Ask everyone to acknowledge they have read it</label>}
      <div className="composer-row">
        <input ref={picker} type="file" className="sr" tabIndex={-1} multiple accept="image/*,video/mp4,video/quicktime,audio/*,.pdf,.txt" aria-label="Attach files" onChange={(e) => attach(e.target.files)} />
        <button type="button" className="roundbtn" aria-label="Attach a photo or file" onClick={() => picker.current?.click()}><Paperclip aria-hidden /></button>
        <textarea className="input" rows={1} aria-label="Write a message" placeholder="Write a message" value={text} maxLength={4000} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && matchMedia("(pointer: fine)").matches) { e.preventDefault(); void send(); } }} />
        <button className="btn yellow send" aria-label="Send" disabled={busy || sending || (!text.trim() && !ready.length)}><SendHorizontal aria-hidden /><span>Send</span></button>
      </div>
    </form> : <p className="muted small" style={{ padding: 16 }}>{staff ? "This conversation has been closed." : "Supervisors post here. Reply to them in a direct message."}</p>}
  </div>;
}

/** For supervisors: who has acknowledged an announcement and who has not, with a reminder for the rest. */
export function AckPanel({ acks }: { acks: { message: string; done: { name: string; at: string }[]; waiting: string[]; preview: string }[] }) {
  const router = useRouter();
  const [said, setSaid] = useState<string | null>(null);
  if (!acks.length) return null;
  return <section className="panel ack-panel" aria-label="Acknowledgements">{acks.map((a) => <details key={a.message} open={a.waiting.length > 0}>
    <summary><strong>{a.done.length} of {a.done.length + a.waiting.length} acknowledged</strong><span className="small muted"> · “{a.preview}”</span></summary>
    <div className="meter" aria-hidden><i style={{ width: `${(a.done.length / Math.max(1, a.done.length + a.waiting.length)) * 100}%` }} /></div>
    {a.waiting.length > 0 && <p className="small">Not yet: {a.waiting.slice(0, 12).join(", ")}{a.waiting.length > 12 ? ` and ${a.waiting.length - 12} more` : ""}</p>}
    {a.done.length > 0 && <p className="small muted">Done: {a.done.map((d) => `${d.name} (${d.at})`).join(", ")}</p>}
    {a.waiting.length > 0 && <button type="button" className="btn quiet small" onClick={async () => { const r = await act<{ reminded: number }>("chat.remind", { messageId: a.message }); setSaid(r.ok ? `Reminded ${r.data.reminded} ${r.data.reminded === 1 ? "person" : "people"}` : r.error); router.refresh(); }}>Remind the rest</button>}
  </details>)}{said && <p role="status" className="small">{said}</p>}</section>;
}

/** How long one conversation is kept, chosen from a short list. "Company rule" follows the company's retention settings. */
export function KeepFor({ channelId, months }: { channelId: string; months: number | null }) {
  const router = useRouter();
  const [said, setSaid] = useState("");
  return <span className="keep-for"><select className="input small" aria-label="Kept for" defaultValue={months ? String(months) : ""} onChange={async (e) => { setSaid("Saving"); const r = await act("chat.keep", { channelId, months: e.target.value }); setSaid(r.ok ? "Saved" : r.error); if (r.ok) router.refresh(); }}>
    <option value="">Company rule</option>{[1, 3, 6, 12, 24, 36, 72].map((m) => <option key={m} value={m}>{m} months</option>)}</select>{said && <small role="status">{said}</small>}</span>;
}
