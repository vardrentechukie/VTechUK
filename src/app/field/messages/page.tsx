import { ChannelList } from "@/components/channel-list";
import { Live } from "@/components/live";
import { Plus } from "lucide-react";
import { whenText } from "@/domain/time";
import { listChannels, searchMessages, waitingAcks } from "@/server/chat";
import { signedIn } from "@/server/principal";
export default async function Messages({ searchParams }: { searchParams: Promise<{ q?: string; show?: string }> }) {
  const p = await signedIn(), q = await searchParams;
  const [channels, found, acks] = await Promise.all([listChannels(p), searchMessages(p, q.q ?? ""), waitingAcks(p)]);
  return <><Live topics={["chat"]} /><div className="row between msg-title"><h1>Messages</h1><a className="roundbtn plus" href="/field/messages/new" aria-label="New conversation"><Plus aria-hidden /></a></div>
    {acks.length > 0 && <section className="panel tint m-yellow stack" style={{ gap: 8 }}><h2>Please acknowledge</h2>{acks.map((a) => <a key={a.id} className="btn" href={`/field/messages/${a.channel_id}`}>{a.channel}</a>)}</section>}
    {q.q && <section className="panel"><h2>Matching “{q.q}”</h2>{found.length ? <ul className="found">{found.map((m) => <li key={m.id}><a href={`/field/messages/${m.channel_id}`}><strong>{m.channel}</strong><span className="small muted"> · {m.author}, {whenText(m.created_at)}</span><span className="found-snip">{m.snippet.split(/(«[^»]*»)/).map((s, i) => s.startsWith("«") ? <mark key={i}>{s.slice(1, -1)}</mark> : s)}</span></a></li>)}</ul> : <p className="muted">Nothing found.</p>}</section>}
    <ChannelList channels={channels} base="/field/messages" q={q.q} show={q.show} />
</>;
}
