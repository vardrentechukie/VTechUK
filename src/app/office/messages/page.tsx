import type { Metadata } from "next";
import { ChannelList } from "@/components/channel-list";
import { ActionForm } from "@/components/form";
import { Live } from "@/components/live";
import { Head, Panel, opts } from "@/components/ui";
import { contacts, listChannels } from "@/server/chat";
import { signedIn } from "@/server/principal";
export const metadata: Metadata = { title: "Messages" };
export default async function Messages() {
  const p = await signedIn(), [channels, people] = await Promise.all([listChannels(p), contacts(p)]), unread = channels.reduce((n, c) => n + c.unread, 0);
  return <><Live topics={["chat"]} /><Head tint="lavender" title="Messages">{unread ? `${unread} unread.` : "You are up to date."}</Head><div className="page"><div className="chat"><ChannelList channels={channels} base="/office/messages" /><div className="stack"><Panel title="Message someone directly"><ActionForm target={{ action: "chat.direct" }} submit="Open conversation" go="/office/messages/{id}" fields={[{ name: "personId", label: "Person", type: "select", required: true, options: opts(people) }]} /></Panel>
    <Panel title="New channel"><ActionForm target={{ action: "chat.create" }} submit="Create" go="/office/messages/{id}" fields={[{ name: "name", label: "Name", required: true }, { name: "kind", label: "Who can post", type: "select", required: true, value: "channel", options: [{ value: "channel", label: "Everyone in it" }, { value: "announcement", label: "Supervisors only, for announcements" }] }, { name: "siteId", label: "Who can read it", type: "select", value: "", options: [{ value: "", label: "Everyone" }, ...p.sites.map((s) => ({ value: s.id, label: `People at ${s.name}` }))] }]} /></Panel></div></div></div></>;
}
