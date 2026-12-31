import type { Metadata } from "next";
import { ChannelList } from "@/components/channel-list";
import { ActionForm } from "@/components/form";
import { Live } from "@/components/live";
import { Head, Panel, opts } from "@/components/ui";
import { whenText } from "@/domain/time";
import { contacts, listChannels, myContracts, searchMessages, waitingAcks } from "@/server/chat";
import { signedIn } from "@/server/principal";
import { inTenant } from "@/server/action";
export const metadata: Metadata = { title: "Messages" };
const roleOpts = [{ value: "officer", label: "Officers" }, { value: "supervisor", label: "Supervisors" }, { value: "controller", label: "Controllers" }, { value: "administrator", label: "Administrators" }];
export default async function Messages({ searchParams }: { searchParams: Promise<{ q?: string; show?: string }> }) {
  const p = await signedIn(), q = await searchParams, [channels, people, found, acks, contracts] = await Promise.all([listChannels(p), contacts(p), searchMessages(p, q.q ?? ""), waitingAcks(p), p.role === "officer" ? [] : myContracts(p)]);
  const clients = p.can("clients.manage") ? await inTenant(p, async ({ db }) => (await db.query("select id, title as name from items where kind = 'client' and status = 'active' order by title")).rows as { id: string; name: string }[]) : [];
  const unread = channels.reduce((n, c) => n + c.unread, 0);
  return <><Live topics={["chat"]} /><Head title="Messages">{unread ? `${unread} unread.` : "You are up to date."}</Head><div className="page"><div className="chat convo-layout">
    <ChannelList channels={channels} base="/office/messages" q={q.q} show={q.show} />
    <div className="stack">
      {q.q && <Panel title={`Messages matching “${q.q}”`}>{found.length ? <ul className="found">{found.map((m) => <li key={m.id}><a href={`/office/messages/${m.channel_id}`}><strong>{m.channel}</strong><span className="small muted"> · {m.author}, {whenText(m.created_at)}</span><span className="found-snip">{m.snippet.split(/(«[^»]*»)/).map((s, i) => s.startsWith("«") ? <mark key={i}>{s.slice(1, -1)}</mark> : s)}</span></a></li>)}</ul> : <p className="muted">Nothing found in conversations you can read.</p>}</Panel>}
      {acks.length > 0 && <Panel title="Waiting for you to acknowledge" className="tint m-yellow">{acks.map((a) => <p key={a.id}><a href={`/office/messages/${a.channel_id}`}><strong>{a.channel}</strong></a>: {a.body.slice(0, 140)}</p>)}</Panel>}
      <Panel title="Message someone"><ActionForm target={{ action: "chat.direct" }} submit="Open conversation" go="/office/messages/{id}" fields={[{ name: "personId", label: "Person", type: "select", required: true, options: opts(people) }]} /></Panel>
      {p.role !== "officer" && <Panel title="Start a group or channel"><ActionForm target={{ action: "chat.create" }} submit="Create" go="/office/messages/{id}" fields={[
        { name: "kind", label: "What kind", type: "select", required: true, value: "channel", options: [{ value: "channel", label: "Channel: a site, role or contract team" }, { value: "group", label: "Private group: people you choose" }, { value: "announcement", label: "Announcements: supervisors post, everyone reads" }, ...(clients.length ? [{ value: "client", label: "Client conversation: shared with a client" }] : [])] },
        { name: "name", label: "Name", required: true, placeholder: "Eastgate night team" },
        { name: "topic", label: "What it is for", placeholder: "Optional" },
        { name: "members", label: "People", type: "checks", options: opts(people), when: { name: "kind", is: "group" } },
        { name: "siteId", label: "Site", type: "select", value: "", options: [{ value: "", label: "Every site" }, ...p.sites.map((s) => ({ value: s.id, label: s.name }))], when: { name: "kind", is: "channel" } },
        { name: "contractId", label: "Or a contract (uses its site)", type: "select", value: "", options: [{ value: "", label: "None" }, ...contracts.map((c) => ({ value: c.id, label: c.name }))], when: { name: "kind", is: "channel" } },
        { name: "roles", label: "Only these roles (leave empty for everyone)", type: "checks", options: roleOpts, when: { name: "kind", is: "channel" } },
        { name: "siteId", label: "Site", type: "select", value: "", options: [{ value: "", label: "Every site" }, ...p.sites.map((s) => ({ value: s.id, label: s.name }))], when: { name: "kind", is: "announcement" } },
        { name: "clientId", label: "Client", type: "select", options: opts(clients), when: { name: "kind", is: "client" } },
        { name: "siteId", label: "Their site", type: "select", value: "", options: [{ value: "", label: "All their sites" }, ...p.sites.map((s) => ({ value: s.id, label: s.name }))], when: { name: "kind", is: "client" } },
      ]} /></Panel>}
    </div></div></div></>;
}
