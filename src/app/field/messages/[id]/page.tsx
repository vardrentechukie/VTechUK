import { whenText } from "@/domain/time";
import { Thread } from "@/components/chat";
import { Live } from "@/components/live";
import { listChannels, readChannel } from "@/server/chat";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
export default async function Channel({ params }: { params: Promise<{ id: string }> }) {
  const p = await signedIn(), { id } = await params;
  const messages = await orNotFound(readChannel(p, id));
  const channel = (await listChannels(p)).find((c) => c.id === id)!;
  return <><Live topics={["chat"]} /><div className="row"><a href="/field/messages">Back</a><h1>{channel.name}</h1></div><Thread channel={id} me={p.id} canPost={channel.kind !== "announcement" || p.role !== "officer"} messages={messages.map((m) => ({ id: m.id, body: m.body, author: m.author, author_id: m.author_id, when: whenText(m.created_at) }))} /></>;
}
