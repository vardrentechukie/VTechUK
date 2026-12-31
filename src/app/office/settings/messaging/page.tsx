import type { Metadata } from "next";
import { ActButton, ActionForm } from "@/components/form";
import { KeepFor } from "@/components/messenger";
import { Head, Panel, opts } from "@/components/ui";
import { whenText } from "@/domain/time";
import { contacts, messagingOverview } from "@/server/chat";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
import { scannerReady } from "@/server/scan";
export const metadata: Metadata = { title: "Messaging" };
const kinds: Record<string, string> = { channel: "Channel", direct: "Direct", announcement: "Announcements", thread: "Thread", client: "Client" };
/**
 * For administrators: every conversation's shape (who, how many messages, when) but never what was said. Reading content means an export,
 * which needs a reason and a second administrator, and is recorded in the audit trail.
 */
export default async function Messaging() {
  const p = await signedIn(), v = await orNotFound(messagingOverview(p)), people = await contacts(p);
  const waiting = v.exports.filter((e) => e.status === "asked");
  return <><Head title="Messaging">What exists and how it is kept. You can see who is talking and when, not what they said.</Head><div className="page">
    <div className="stats figs"><div className="fig"><span className="fig-label">Conversations</span><strong>{v.channels.length}</strong><span className="fig-sub">{v.channels.filter((c) => c.held).length} under a legal hold</span></div>
      <div className="fig"><span className="fig-label">Virus checking</span><strong>{scannerReady() ? "On" : "Not set up"}</strong><span className="fig-sub">{scannerReady() ? `${v.waiting} waiting, ${v.blocked} stopped` : "Attachments wait until it is set up"}</span></div>
      <div className="fig"><span className="fig-label">Exports waiting</span><strong>{waiting.length}</strong><span className="fig-sub">Need a second administrator</span></div></div>

    {waiting.length > 0 && <Panel title="Exports waiting for approval">{waiting.map((e) => <div key={e.id} className="row between" style={{ padding: "8px 0" }}><div><strong>{e.what}</strong><p className="small muted">Asked by {e.asked}, {whenText(e.created_at)}. Reason: {e.reason}</p></div>
      {e.asked_by === p.id ? <span className="small muted">Another administrator must approve</span> : <div className="row"><ActButton target={{ action: "chat.export_decide" }} input={{ id: e.id, approve: true }} label="Approve" tone="small" confirm="Approve this export? The person who asked will be able to download the messages once." /><ActButton target={{ action: "chat.export_decide" }} input={{ id: e.id, approve: false }} label="Refuse" tone="quiet small" /></div>}</div>)}</Panel>}

    <Panel title="Conversations" flush><div className="scroll"><table><thead><tr><th>Conversation</th><th>Kind</th><th>Who</th><th className="num">Messages</th><th className="num">Files</th><th>Last</th><th>Kept for</th><th>Hold</th></tr></thead><tbody>
      {v.channels.map((c) => <tr key={c.id}><td><strong>{c.name}</strong>{c.archived && <span className="small muted"> (closed)</span>}</td><td>{c.kind === "channel" && c.people ? "Private group" : kinds[c.kind]}</td><td className="small">{c.people ?? c.site ?? "Everyone"}</td><td className="num">{c.messages}</td><td className="num">{c.files}</td><td className="small">{c.last_at ? whenText(c.last_at) : "Never"}</td>
        <td><KeepFor channelId={c.id} months={c.retention_months} /></td>
        <td>{c.held ? <><span className="chip" title={c.hold_reason ?? ""}>Held</span> <ActButton target={{ action: "chat.hold" }} input={{ channelId: c.id, on: false }} label="Release" tone="quiet small" confirm="Release the hold? Its messages will then follow the keeping rules." /></> : <ActButton target={{ action: "chat.hold" }} input={{ channelId: c.id, on: true }} ask={{ name: "reason", label: "Why must it be kept?" }} label="Hold" tone="quiet small" />}</td></tr>)}
    </tbody></table></div></Panel>

    <div className="split">
      <Panel title="Ask to export messages"><p className="small muted">For a claim, a police request, a grievance or a subject access request. Another administrator must approve it, and it can be downloaded once, within a week.</p>
        <ActionForm target={{ action: "chat.export_ask" }} submit="Ask for approval" fields={[
          { name: "what", label: "What", type: "select", value: "channel", options: [{ value: "channel", label: "One conversation" }, { value: "person", label: "Everything one person wrote" }] },
          { name: "channelId", label: "Conversation", type: "select", options: v.channels.map((c) => ({ value: c.id, label: `${c.name}${c.people ? ` (${c.people})` : ""}` })), when: { name: "what", is: "channel" } },
          { name: "personId", label: "Person", type: "select", options: opts(people), when: { name: "what", is: "person" } },
          { name: "reason", label: "Reason", type: "long", required: true }]} /></Panel>
      <Panel title="Erase what someone wrote"><p className="small muted">For a data protection erasure request. Their messages are replaced with a note that they were removed; the fact that a message was sent stays. Conversations under a legal hold are kept. This cannot be undone.</p>
        <ActionForm target={{ action: "chat.erase" }} submit="Erase their messages" tone="danger" fields={[{ name: "personId", label: "Person", type: "select", required: true, options: opts(people) }, { name: "sure", label: "I understand this cannot be undone", type: "check", required: true }]} /></Panel>
    </div>

    {v.exports.length > 0 && <Panel title="Export history" flush><ul className="list">{v.exports.map((e) => <li key={e.id}><div><strong>{e.what}</strong><p className="small muted">{e.status === "asked" ? "Waiting" : e.status === "approved" ? `Approved by ${e.decided}` : e.status === "refused" ? `Refused by ${e.decided}` : e.status === "downloaded" ? `Downloaded, approved by ${e.decided}` : "Expired"} · asked by {e.asked}, {whenText(e.created_at)}</p></div>{e.status === "approved" && e.asked_by === p.id && <a className="btn small" href={`/api/files/chat-export/${e.id}`}>Download (once)</a>}</li>)}</ul></Panel>}
  </div></>;
}
