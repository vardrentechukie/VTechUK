import type { Metadata } from "next";
import { whenText } from "@/domain/time";
import { ActButton, ActionForm } from "@/components/form";
import { Empty, Head, Panel, State } from "@/components/ui";
import { clientAccess } from "@/server/clients";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
export const metadata: Metadata = { title: "Client logins" };
const words: Record<string, string> = { refused: "Refused", stopped: "Stopped" };
export default async function ClientAccess() {
  const p = await signedIn(), v = await orNotFound(clientAccess(p));
  return <><Head title="Client logins">Lets a client see how their own sites are looked after. A second person has to agree each one.</Head><div className="page">
    <Panel flush>{v.users.length ? <div className="scroll"><table><thead><tr><th>Who</th><th>Client</th><th>Can see</th><th>Last signed in</th><th>State</th><th><span className="sr">Change</span></th></tr></thead><tbody>{v.users.map((u) => <tr key={u.id}><td><strong>{u.name}</strong><div className="small muted">{u.email}</div></td><td>{u.client}</td><td>{u.site_ids.map((s) => v.names.get(s)).join(", ")}{u.see_invoices && <div className="small muted">And their invoices</div>}</td><td>{u.last_seen_at ? whenText(u.last_seen_at) : "Never"}</td><td>{words[u.status] ? <span className="state">{words[u.status]}</span> : <State is={u.status} />}{u.status === "requested" && <div className="small muted">Asked for by {u.asked_by}</div>}</td>
      <td><div className="row" style={{ gap: 6 }}>{u.status === "requested" && u.requested_by !== p.id && <ActButton target={{ action: "client.decide" }} input={{ id: u.id, to: "active" }} label="Agree" tone="small" confirm={`${u.name} at ${u.client} can sign in and see these sites whenever they like. We email them now.`} />}{u.status === "requested" && <ActButton target={{ action: "client.decide" }} input={{ id: u.id, to: "refused" }} label={u.requested_by === p.id ? "Withdraw" : "Refuse"} tone="quiet small" />}{u.status === "active" && <ActButton target={{ action: "client.decide" }} input={{ id: u.id, to: "stopped" }} label="Stop" tone="quiet small" confirm={`${u.name} is signed out now and cannot sign in again.`} />}</div></td></tr>)}</tbody></table></div> : <Empty>No client has a login yet.</Empty>}</Panel>
    {v.clients.map((c) => <Panel key={c.id}><details><summary>Give someone at {c.title} a login</summary>{v.sites[c.id].length ? <ActionForm two target={{ action: "client.ask" }} extra={{ clientId: c.id }} submit="Ask for a second person to agree" saved="Sent to the other administrators" fields={[{ name: "name", label: "Their name", required: true }, { name: "email", label: "Their work email", type: "email", required: true }, { name: "siteIds", label: "Sites they can see", type: "checks", options: v.sites[c.id].map((s) => ({ value: s.id, label: s.name })) }, { name: "seeInvoices", label: "They can also see invoices", type: "check", wide: true }]} /> : <p>They have no running contract with a site. <a href="/office/registers/contract">Add one first</a>.</p>}</details></Panel>)}
    {!v.clients.length && <Panel><p>Add a <a href="/office/registers/client">client</a> first.</p></Panel>}</div></>;
}
