import { ChannelList } from "@/components/channel-list";
import { ActionForm } from "@/components/form";
import { Live } from "@/components/live";
import { opts } from "@/components/ui";
import { contacts, listChannels } from "@/server/chat";
import { signedIn } from "@/server/principal";
export default async function Messages() {
  const p = await signedIn();
  const [channels, people] = await Promise.all([listChannels(p), contacts(p)]);
  return <><Live topics={["chat"]} /><h1>Messages</h1><ChannelList channels={channels} base="/field/messages" /><details className="panel"><summary>Message someone directly</summary><ActionForm target={{ action: "chat.direct" }} submit="Open conversation" go="/field/messages/{id}" fields={[{ name: "personId", label: "Person", type: "select", required: true, options: opts(people) }]} /></details></>;
}
