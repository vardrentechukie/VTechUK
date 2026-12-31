import type { Metadata } from "next";
import { ChannelList } from "@/components/channel-list";
import { Live } from "@/components/live";
import { Plus } from "lucide-react";
import { Head, Panel } from "@/components/ui";
import { whenText } from "@/domain/time";
import { listChannels, searchMessages, waitingAcks } from "@/server/chat";
import { signedIn } from "@/server/principal";
export const metadata: Metadata = { title: "Messages" };
export default async function Messages({ searchParams }: { searchParams: Promise<{ q?: string; show?: string }> }) {
  const p = await signedIn(), q = await searchParams, [channels, found, acks] = await Promise.all([listChannels(p), searchMessages(p, q.q ?? ""), waitingAcks(p)]);
  const unread = channels.reduce((n, c) => n + c.unread, 0);
  return <><Live topics={["chat"]} /><Head title="Messages" actions={<a className="roundbtn plus" href="/office/messages/new" aria-label="New conversation" title="New conversation"><Plus aria-hidden /></a>}>{unread ? `${unread} unread.` : "You are up to date."}</Head><div className="page"><div className="chat convo-layout">
    <ChannelList channels={channels} base="/office/messages" q={q.q} show={q.show} />
    <div className="stack">
      {q.q && <Panel title={`Messages matching “${q.q}”`}>{found.length ? <ul className="found">{found.map((m) => <li key={m.id}><a href={`/office/messages/${m.channel_id}`}><strong>{m.channel}</strong><span className="small muted"> · {m.author}, {whenText(m.created_at)}</span><span className="found-snip">{m.snippet.split(/(«[^»]*»)/).map((s, i) => s.startsWith("«") ? <mark key={i}>{s.slice(1, -1)}</mark> : s)}</span></a></li>)}</ul> : <p className="muted">Nothing found in conversations you can read.</p>}</Panel>}
      {acks.length > 0 && <Panel title="Waiting for you to acknowledge" className="tint m-yellow">{acks.map((a) => <p key={a.id}><a href={`/office/messages/${a.channel_id}`}><strong>{a.channel}</strong></a>: {a.body.slice(0, 140)}</p>)}</Panel>}
      {!q.q && !acks.length && <Panel title="Pick a conversation"><p className="muted">Choose one on the left, or press + to start a new one.</p><a className="btn yellow" href="/office/messages/new">New conversation</a></Panel>}
    </div></div></div></>;
}
