import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { brand } from "@/config/brand";
import { clientNoticeGate } from "@/server/data-protection";
import { DpGate } from "@/components/dp-gate";
import { dayText, timeText } from "@/domain/time";
import { ClientOut, ClientReply } from "@/components/client-gate";
import { Head } from "@/components/ui";
import { clientThread } from "@/server/chat-client";
export const metadata: Metadata = { title: "Messages", referrer: "no-referrer" };
export const dynamic = "force-dynamic";
export default async function ClientConversation({ params }: { params: Promise<{ id: string }> }) {
  const gate = await clientNoticeGate();
  const v = await clientThread((await params).id);
  if (!v) redirect("/client/messages");
  /* eslint-disable @next/next/no-img-element */
  return <><header className="mast plainmast"><a href="/client"><img className="mark" src={brand.assets.wordmark} alt={brand.name} width={122} height={26} /></a><div className="row"><a className="btn quiet small" href="/client/messages">All messages</a><ClientOut /></div></header>
    <main style={{ maxWidth: 860, margin: "0 auto" }}><Head title={v.channel.name}>{v.channel.topic || `With ${v.company}`}</Head><div className="page"><div className="panel flush thread convo-thread"><div className="log" role="log" aria-label="Messages">
      {!v.messages.length && <p className="muted convo-empty">No messages yet.</p>}
      {v.messages.map((m, i) => <div key={m.id} style={{ display: "contents" }}>{(i === 0 || v.messages[i - 1].author !== m.author) && <div className={`msg-who ${m.mine ? "me" : ""}`}>{m.mine ? "You" : m.author} · {dayText(m.created_at)}, {timeText(m.created_at)}</div>}
        <div className={`msg ${m.mine ? "me" : ""}`}><span className="msg-body">{m.body}</span>{m.files.length > 0 && <ul className="msg-files">{m.files.map((f) => <li key={f.id}>{f.status === "clean" ? <a href={`/api/client/chat-file/${f.id}`} target="_blank" rel="noopener"><span>{f.filename}</span></a> : <span className="file-wait"><span>{f.filename}<small>Being checked</small></span></span>}</li>)}</ul>}</div></div>)}
    </div>{v.channel.archived_at ? <p className="muted small" style={{ padding: 16 }}>This conversation has been closed.</p> : <ClientReply channel={v.channel.id} />}</div>
    <p className="small muted">For anything urgent, phone the control room. In an emergency, call 999.</p></div></main>{gate && <DpGate notice={gate} to="client" />}</>;
}
