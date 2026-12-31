import { ChannelList } from "@/components/channel-list";
import { ConversationView } from "@/components/conversation-view";
import { Live } from "@/components/live";
import { listChannels, readChannel } from "@/server/chat";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
export default async function Channel({ params }: { params: Promise<{ id: string }> }) {
  const p = await signedIn(), { id } = await params, view = await orNotFound(readChannel(p, id)), channels = await listChannels(p);
  return <><Live topics={["chat"]} /><div className="page"><div className="chat convo-layout open"><ChannelList channels={channels} base="/office/messages" current={id} /><ConversationView p={p} v={view} back="/office/messages" /></div></div></>;
}
