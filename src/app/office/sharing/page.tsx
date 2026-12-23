import type { Metadata } from "next";
import { whenText } from "@/domain/time";
import { ActButton } from "@/components/form";
import { Empty, Head, Panel, State } from "@/components/ui";
import { listShares } from "@/server/evidence";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
export const metadata: Metadata = { title: "Sharing" };
export default async function Sharing() {
  const p = await signedIn(), rows = await orNotFound(listShares(p)), waiting = rows.filter((s) => s.status === "requested"), live = (s: (typeof rows)[number]) => s.status === "approved" && s.expires_at! > new Date();
  return <><Head tint="lilac" title="Sharing">{waiting.length ? `${waiting.length} request${waiting.length === 1 ? "" : "s"} waiting. ` : ""}Nothing leaves the organisation until a second person approves it.</Head><div className="page"><Panel flush>{rows.length ? <ul className="list">{rows.map((s) => <li key={s.id}><span><strong>{s.label}</strong><span style={{ display: "block" }}>For {s.recipient}. {s.reason}</span><span className="small muted">Asked for by {s.requester}, {whenText(s.created_at)}{s.decider && `. Decided by ${s.decider}`}{s.expires_at && s.status === "approved" && `. ${live(s) ? "Works" : "Worked"} until ${whenText(s.expires_at)}, opened ${s.opened_count} time${s.opened_count === 1 ? "" : "s"}`}</span></span>
    <div className="row" style={{ justifyContent: "flex-end" }}>{s.status === "approved" && !live(s) ? <span className="state">Expired</span> : <State is={s.status} />}{s.status === "requested" && s.requested_by !== p.id && <><ActButton target={{ action: "share.decide" }} input={{ id: s.id, to: "approved" }} label="Approve" tone="small" title="Share this outside the organisation?" confirm={`${s.label} will be available to anyone with the link for ${s.days} day${s.days === 1 ? "" : "s"}. It is meant for ${s.recipient}.`} once={{ label: "Send this link to the recipient.", from: "link" }} /><ActButton target={{ action: "share.decide" }} input={{ id: s.id, to: "refused" }} label="Refuse" tone="quiet small" /></>}{live(s) && <ActButton target={{ action: "share.decide" }} input={{ id: s.id, to: "revoked" }} label="Stop sharing" tone="quiet small" confirm="The link stops working at once." />}</div></li>)}</ul> : <Empty>Nothing has been shared.</Empty>}</Panel></div></>;
}
