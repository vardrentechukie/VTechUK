import { recordStatuses, type RecordStatus } from "@/domain/lifecycle";

const labels: Record<RecordStatus, string> = {
  draft: "Draft",
  pending: "Pending",
  active: "Active",
  overdue: "Overdue",
  approved: "Approved",
  rejected: "Rejected",
  resolved: "Resolved",
  locked: "Locked",
  archived: "Archived",
  failed: "Failed",
};

/** The state is always written out, so colour is never the only signal. */
export function StatusBadge({ status }: { status: RecordStatus }) {
  return <span className={`badge badge-${recordStatuses.includes(status) ? status : "draft"}`}>{labels[status]}</span>;
}
