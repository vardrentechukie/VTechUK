import { ChannelList } from "@/components/channel-list";
import { ActionForm } from "@/components/form";
import { Live } from "@/components/live";
import { opts } from "@/components/ui";
import { whenText } from "@/domain/time";
import { contacts, listChannels, searchMessages, waitingAcks } from "@/server/chat";
import { signedIn } from "@/server/principal";
export default async function Messages({ searchParams }: { searchParams: Promise<{ q?: string; show?: string }> }) {
  const p = await signedIn(), q = await searchParams;
  const [channels, people, found, acks] = await Promise.all([listChannels(p), contacts(p), searchMessages(p, q.q ?? ""), waitingAcks(p)]);
  return <><Live topics={["chat"]} /><h1>Messages</h1>
    {acks.length > 0 && <section className="panel tint m-yellow stack" style={{ gap: 8 }}><h2>Please acknowledge</h2>{acks.map((a) => <a key={a.id} className="btn" href={`/field/messages/${a.channel_id}`}>{a.channel}</a>)}</section>}
    {q.q && <section className="panel"><h2>Matching “{q.q}”</h2>{found.length ? <ul className="found">{found.map((m) => <li key={m.id}><a href={`/field/messages/${m.channel_id}`}><strong>{m.channel}</strong><span className="small muted"> · {m.author}, {whenText(m.created_at)}</span><span className="found-snip">{m.snippet.split(/(«[^»]*»)/).map((s, i) => s.startsWith("«") ? <mark key={i}>{s.slice(1, -1)}</mark> : s)}</span></a></li>)}</ul> : <p className="muted">Nothing found.</p>}</section>}
    <ChannelList channels={channels} base="/field/messages" q={q.q} show={q.show} />
    <details className="panel"><summary>Message someone directly</summary><ActionForm target={{ action: "chat.direct" }} submit="Open conversation" go="/field/messages/{id}" fields={[{ name: "personId", label: "Person", type: "select", required: true, options: opts(people) }]} /></details></>;
}
