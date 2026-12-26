import type { ReactNode } from "react";
import type { RecordStatus } from "@/domain/lifecycle";
import type { RegisterKindDef } from "@/domain/register-kinds";

const states: Record<string, [string, string]> = {
  draft: ["Draft", ""], pending: ["Waiting for review", "warn"], active: ["Active", "good"], overdue: ["Overdue", "bad"], approved: ["Approved", "good"], rejected: ["Sent back", "warn"], resolved: ["Resolved", "good"], locked: ["Locked", "final"], archived: ["Archived", ""], failed: ["Failed", "bad"],
  scheduled: ["Planned", ""], on: ["On shift", "good"], finished: ["Hours to approve", "warn"], paid: ["Paid", "final"], missed: ["Not started", "bad"], cancelled: ["Cancelled", ""],
  open: ["Open", "warn"], accepted: ["Confirmed", "good"], unanswered: ["Not confirmed", "warn"], offered: ["On offer", "warn"], agreed: ["Needs a decision", "warn"], withdrawn: ["Withdrawn", ""],
  published: ["Published", "good"], retired: ["Retired", ""], verified: ["Verified", "good"], withheld: ["Out of use", "warn"], requested: ["Waiting for a decision", "warn"], refused: ["Refused", ""], revoked: ["Revoked", ""], suspended: ["Suspended", "bad"], serious: ["Serious", "warn"], applicant: ["Applicant", ""], onboarding: ["Onboarding", "warn"], left: ["Left", ""],
};
export const State = ({ is, kind }: { is: RecordStatus | string; kind?: RegisterKindDef }) => {
  const own = kind?.statuses.find((s) => s.id === is);
  const [label, tone] = own ? [own.label, own.tone] : states[is] ?? [is, ""];
  return <span className={`state ${tone}`}>{label}</span>;
};
/** The top of every office page: where you are, what needs attention, what you can do. */
export const Head = ({ title, children, actions, code }: { title: string; children?: ReactNode; actions?: ReactNode; code?: string }) =>
  <header className="head"><div>{code && <div className="mono">{code}</div>}<h1>{title}</h1>{children && <p>{children}</p>}</div>{actions && <div className="row no-print">{actions}</div>}</header>;
export const Panel = ({ title, children, flush, className = "", id }: { title?: string; children: ReactNode; flush?: boolean; className?: string; id?: string }) => <section id={id} className={`panel ${flush ? "flush" : ""} ${className}`}>{title && <h2>{title}</h2>}{children}</section>;
export const Empty = ({ children }: { children: ReactNode }) => <p className="muted" style={{ padding: "14px 20px 18px" }}>{children}</p>;
export const initials = (name: string) => name.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
/** Initials, not photographs: the system does not hold pictures of staff. */
export const Faces = ({ names, max = 4 }: { names: string[]; max?: number }) => <span className="faces">{names.slice(0, max).map((n, i) => <span key={n + i} className={`face ${["y", "l", "k"][i % 3]}`} title={n}>{initials(n)}</span>)}{names.length > max && <span className="face">+{names.length - max}</span>}</span>;
export const bytes = (n: number | string) => { const v = Number(n); return v < 1024 ? `${v} bytes` : v < 1_048_576 ? `${Math.round(v / 1024)} KB` : `${(v / 1_048_576).toFixed(1)} MB`; };
export const pounds = (pence: number | string) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(Number(pence) / 100);
export const opts = (list: readonly { id: string; name?: string; display_name?: string }[]) => list.map((x) => ({ value: x.id, label: x.name ?? x.display_name ?? "" }));
