import { whenText } from "@/domain/time";
import { ChannelList } from "@/components/channel-list";
import { Thread } from "@/components/chat";
import { Live } from "@/components/live";
import { Head } from "@/components/ui";
import { listChannels, readChannel } from "@/server/chat";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
export default async function Channel({ params }: { params: Promise<{ id: string }> }) {
  const p = await signedIn(), { id } = await params, messages = await orNotFound(readChannel(p, id)), channels = await listChannels(p), c = channels.find((x) => x.id === id)!;
  return <><Live topics={["chat"]} /><Head tint="lavender" title={c.name} actions={<a className="btn" href="/office/messages">New message</a>}>{c.kind === "direct" ? "Only the two of you can read this." : c.site_id ? "Everyone at the site can read this." : "Everyone in the organisation can read this."}</Head><div className="page"><div className="chat reading"><ChannelList channels={channels} base="/office/messages" current={id} /><Thread channel={id} me={p.id} canPost messages={messages.map((m) => ({ id: m.id, body: m.body, author: m.author, author_id: m.author_id, when: whenText(m.created_at) }))} /></div></div></>;
}
