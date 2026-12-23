import type { ReactNode } from "react";
import type { RecordStatus } from "@/domain/lifecycle";
import type { RegisterKindDef } from "@/domain/register-kinds";

const states: Record<string, [string, string]> = {
  draft: ["Draft", ""], pending: ["Waiting for review", "warn"], active: ["Active", "good"], overdue: ["Overdue", "bad"], approved: ["Approved", "good"], rejected: ["Sent back", "warn"], resolved: ["Resolved", "good"], locked: ["Locked", "final"], archived: ["Archived", ""], failed: ["Failed", "bad"],
  scheduled: ["Planned", ""], on: ["On shift", "good"], finished: ["Hours to approve", "warn"], paid: ["Paid", "final"], missed: ["Not started", "bad"], cancelled: ["Cancelled", ""],
  published: ["Published", "good"], retired: ["Retired", ""], verified: ["Verified", "good"], requested: ["Waiting for a decision", "warn"], refused: ["Refused", ""], revoked: ["Revoked", ""], suspended: ["Suspended", "bad"],
};
export const State = ({ is, kind }: { is: RecordStatus | string; kind?: RegisterKindDef }) => {
  const own = kind?.statuses.find((s) => s.id === is);
  const [label, tone] = own ? [own.label, own.tone] : states[is] ?? [is, ""];
  return <span className={`state ${tone}`}>{label}</span>;
};
/** The band at the top of every office page: where you are, what needs attention, what you can do. */
export const Head = ({ tint, title, children, actions, code }: { tint: string; title: string; children?: ReactNode; actions?: ReactNode; code?: string }) =>
  <header className={`head m-${tint}`}><div>{code && <div className="mono">{code}</div>}<h1>{title}</h1>{children && <p>{children}</p>}</div>{actions && <div className="row no-print">{actions}</div>}</header>;
export const Panel = ({ title, children, flush, className = "", id }: { title?: string; children: ReactNode; flush?: boolean; className?: string; id?: string }) => <section id={id} className={`panel ${flush ? "flush" : ""} ${className}`}>{title && <h2>{title}</h2>}{children}</section>;
export const Empty = ({ children }: { children: ReactNode }) => <p className="muted" style={{ padding: "14px 20px 18px" }}>{children}</p>;
export const bytes = (n: number | string) => { const v = Number(n); return v < 1024 ? `${v} bytes` : v < 1_048_576 ? `${Math.round(v / 1024)} KB` : `${(v / 1_048_576).toFixed(1)} MB`; };
export const pounds = (pence: number | string) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(Number(pence) / 100);
export const opts = (list: readonly { id: string; name?: string; display_name?: string }[]) => list.map((x) => ({ value: x.id, label: x.name ?? x.display_name ?? "" }));
