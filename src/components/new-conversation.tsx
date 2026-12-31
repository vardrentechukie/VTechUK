import { ActionForm } from "./form";
import { Panel, opts } from "./ui";
import { inTenant } from "@/server/action";
import { contacts, myContracts } from "@/server/chat";
import type { Principal } from "@/server/principal";

const roleOpts = [{ value: "officer", label: "Officers" }, { value: "supervisor", label: "Supervisors" }, { value: "controller", label: "Controllers" }, { value: "administrator", label: "Administrators" }];
/** Starting a conversation: a direct message for anyone, and groups, channels, announcements or client conversations for staff. */
export async function NewConversation({ p, base }: { p: Principal; base: string }) {
  const [people, contracts] = await Promise.all([contacts(p), p.role === "officer" ? [] : myContracts(p)]);
  const clients = p.can("clients.manage") ? await inTenant(p, async ({ db }) => (await db.query("select id, title as name from items where kind = 'client' and status = 'active' order by title")).rows as { id: string; name: string }[]) : [];
  const sites = [{ value: "", label: "Every site" }, ...p.sites.map((s) => ({ value: s.id, label: s.name }))];
  return <div className="stack">
    <Panel title="Message someone"><ActionForm target={{ action: "chat.direct" }} submit="Open conversation" go={`${base}/{id}`} fields={[{ name: "personId", label: "Person", type: "select", required: true, options: opts(people) }]} /></Panel>
    {p.role !== "officer" && <Panel title="Start a group or channel"><ActionForm target={{ action: "chat.create" }} submit="Create" go={`${base}/{id}`} fields={[
      { name: "kind", label: "What kind", type: "select", required: true, value: "channel", options: [{ value: "channel", label: "Channel: a site, role or contract team" }, { value: "group", label: "Private group: people you choose" }, { value: "announcement", label: "Announcements: supervisors post, everyone reads" }, ...(clients.length ? [{ value: "client", label: "Client conversation: shared with a client" }] : [])] },
      { name: "name", label: "Name", required: true, placeholder: "Eastgate night team" },
      { name: "topic", label: "What it is for", placeholder: "Optional" },
      { name: "members", label: "People", type: "checks", options: opts(people), when: { name: "kind", is: "group" } },
      { name: "siteId", label: "Site", type: "select", value: "", options: sites, when: { name: "kind", is: "channel" } },
      { name: "contractId", label: "Or a contract (uses its site)", type: "select", value: "", options: [{ value: "", label: "None" }, ...contracts.map((c) => ({ value: c.id, label: c.name }))], when: { name: "kind", is: "channel" } },
      { name: "roles", label: "Only these roles (leave empty for everyone)", type: "checks", options: roleOpts, when: { name: "kind", is: "channel" } },
      { name: "siteId", label: "Site", type: "select", value: "", options: sites, when: { name: "kind", is: "announcement" } },
      { name: "clientId", label: "Client", type: "select", options: opts(clients), when: { name: "kind", is: "client" } },
      { name: "siteId", label: "Their site", type: "select", value: "", options: [{ value: "", label: "All their sites" }, ...p.sites.map((s) => ({ value: s.id, label: s.name }))], when: { name: "kind", is: "client" } },
    ]} /></Panel>}
  </div>;
}
