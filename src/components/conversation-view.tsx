import { Building2, Hash, Lock, Megaphone, MessageSquareText, ShieldAlert, Users } from "lucide-react";
import { dayText, timeText, whenText } from "@/domain/time";
import type { Principal } from "@/server/principal";
import type { ChannelView } from "@/server/chat";
import { ActButton } from "./form";
import { AckPanel, Conversation, type Msg } from "./messenger";

const who = (v: ChannelView) => {
  const c = v.channel;
  if (c.kind === "direct") return "Only the two of you can read this.";
  if (c.members) return `A private group of ${v.people}.`;
  if (c.kind === "client") return `Shared with the client${c.site ? ` for ${c.site}` : ""}, and staff who look after it. Officers cannot see it.`;
  if (c.kind === "thread") return `Supervisors, controllers and administrators${c.site ? ` at ${c.site}` : ""}, and whoever wrote the ${c.topic === "Incident" ? "incident" : "handover"}.`;
  const roles = c.roles ? ` (${c.roles.join(", ")}s)` : "";
  return `${c.site ? `People at ${c.site}` : "Everyone in the company"}${roles}. ${v.people} ${v.people === 1 ? "person" : "people"}.`;
};
const iconOf = (v: ChannelView) => { const c = v.channel; return c.kind === "announcement" ? Megaphone : c.kind === "client" ? Building2 : c.kind === "thread" ? (c.topic === "Incident" ? ShieldAlert : MessageSquareText) : c.members ? Lock : c.roles ? Users : Hash; };

/** The header, acknowledgement summary and messages of one conversation, for the office and the phone alike. */
export function ConversationView({ p, v, back, emergency }: { p: Principal; v: ChannelView; back?: string; emergency?: React.ReactNode }) {
  const c = v.channel, staff = p.role !== "officer", Icon = iconOf(v);
  const messages: Msg[] = v.messages.map((m) => ({ ...m, when: timeText(m.created_at), day: dayText(m.created_at), created_at: undefined } as unknown as Msg));
  const acks = v.acks.map((a) => ({ ...a, done: a.done.map((d) => ({ name: d.name, at: whenText(d.at) })), preview: (v.messages.find((m) => m.id === a.message)?.body ?? "").slice(0, 60) }));
  return <div className="convo-view">
    <header className="convo-head">
      {back && <a className="roundbtn" href={back} aria-label="All conversations">←</a>}
      <span className={`convo-face ${c.kind}`} aria-hidden>{c.kind === "direct" ? c.name.split(/[ ,]+/).map((w) => w[0]).join("").slice(0, 2) : <Icon />}</span>
      <div className="grow"><h1>{c.name}</h1><p className="small muted">{who(v)}{c.held ? " Kept under a legal hold." : ""}</p></div>
      <div className="row convo-tools">
        {emergency}
        {c.record_id && staff && <a className="btn quiet small" href={`/office/records/${c.record_id}`}>Open the record</a>}
        {c.held && <span className="chip">Legal hold</span>}
        {staff && c.kind !== "direct" && <details className="menu"><summary className="btn quiet small">More</summary><div className="menulist">
          {!c.held && p.can("record.review") && <ActButton target={{ action: "chat.hold" }} input={{ channelId: c.id, on: true }} ask={{ name: "reason", label: "Why must it be kept? For example a claim, a complaint or a police request" }} label="Keep it (legal hold)" tone="quiet small" />}
          {p.role === "administrator" && <a href="/office/settings/messaging">Retention and exports</a>}
          <ActButton target={{ action: "chat.archive" }} input={{ channelId: c.id, on: !c.archived }} label={c.archived ? "Reopen" : "Close the conversation"} tone="quiet small" />
        </div></details>}
      </div>
    </header>
    {staff && <AckPanel acks={acks} />}
    <Conversation channel={c.id} me={p.id} messages={messages} canPost={v.canPost} direct={c.kind === "direct"} staff={staff} ackable={staff && c.kind !== "direct"} record={staff} />
  </div>;
}
