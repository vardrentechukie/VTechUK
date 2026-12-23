import { whenText } from "@/domain/time";
import { ChannelList } from "@/components/channel-list";
import { Thread } from "@/components/chat";
import { Live } from "@/components/live";
import { Head, Panel } from "@/components/ui";
import { announcementReaders, listChannels, readChannel } from "@/server/chat";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
export default async function Channel({ params }: { params: Promise<{ id: string }> }) {
  const p = await signedIn(), { id } = await params, messages = await orNotFound(readChannel(p, id)), channels = await listChannels(p), c = channels.find((x) => x.id === id)!, readers = await announcementReaders(p, id), unread = readers?.filter((r) => !r.read) ?? [];
  return <><Live topics={["chat"]} /><Head title={c.name} actions={<a className="btn" href="/office/messages">New message</a>}>{c.kind === "direct" ? "Only the two of you can read this." : c.site_id ? "Everyone at the site can read this." : "Everyone in the organisation can read this."}</Head><div className="page"><div className="chat reading"><ChannelList channels={channels} base="/office/messages" current={id} /><div className="stack">{readers && <Panel><details><summary>Latest announcement read by {readers.length - unread.length} of {readers.length}</summary>{unread.length ? <p>Not yet: {unread.map((r) => r.name).join(", ")}.</p> : <p>Everyone has read it.</p>}</details></Panel>}<Thread channel={id} me={p.id} canPost record messages={messages.map((m) => ({ id: m.id, body: m.body, author: m.author, author_id: m.author_id, when: whenText(m.created_at) }))} /></div></div></div></>;
}
