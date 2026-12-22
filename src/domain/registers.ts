import { parseReference } from "./codes.ts";

export type FieldKind = "text" | "textarea" | "select" | "datetime";
export type RegisterField = { key: string; label: string; kind: FieldKind; required?: boolean; options?: string[]; hint?: string };
export type RegisterKind = {
  id: string; label: string; plural: string; prefix: string; group: "control" | "records";
  /** Who may read: ops core staff, medical responders, or only the author and supervisors. */
  access: "ops" | "medical" | "evidence" | "security" | "author-or-supervisor" | "supervisor";
  /** Only supervisors or control may create or change these. */
  supervisorWrites?: boolean;
  statuses: { code: string; label: string }[];
  /** Once a record reaches one of these statuses its content is locked; only the status and history can change. */
  lockedFrom?: string[];
  fields: RegisterField[];
  note?: string;
};

const s = (rows: [string, string][]) => rows.map(([code, label]) => ({ code, label }));
const incidentRef: RegisterField = { key: "incidentRef", label: "Linked incident reference", kind: "text", hint: "For example INC-OCS-2026-000142" };

export const registerKinds: RegisterKind[] = [
  { id: "dispatch", label: "Dispatch task", plural: "Dispatch queue", prefix: "CAD", group: "control", access: "ops", supervisorWrites: true,
    statuses: s([["CAD-00", "Call received"], ["CAD-01", "Awaiting assignment"], ["CAD-02", "Officer assigned"], ["CAD-03", "Assignment acknowledged"], ["CAD-04", "Officer en route"], ["CAD-05", "Officer on scene"], ["CAD-06", "Incident being dealt with"], ["CAD-07", "Additional resources requested"], ["CAD-08", "External agency requested"], ["CAD-09", "Operationally resolved"], ["CAD-10", "Closed"], ["CAD-11", "Cancelled"]]),
    fields: [{ key: "title", label: "Call summary", kind: "text", required: true }, { key: "priority", label: "Priority", kind: "select", options: ["P1", "P2", "P3", "P4", "P5"], required: true }, { key: "location", label: "Location", kind: "text" }, { key: "assignee", label: "Assigned officer", kind: "text" }, incidentRef, { key: "details", label: "Details", kind: "textarea" }],
    note: "A dispatch task and an incident report stay separate but linked. Never delay calling emergency services while waiting for an internal response." },
  { id: "welfare", label: "Welfare check", plural: "Welfare checks", prefix: "WEL", group: "control", access: "ops",
    statuses: s([["WEL-01", "Routine welfare check"], ["WEL-02", "Overdue welfare check"], ["WEL-03", "Failed contact"], ["WEL-04", "Welfare concern"], ["WEL-OK", "Confirmed safe"]]),
    fields: [{ key: "title", label: "Officer or person", kind: "text", required: true }, { key: "location", label: "Location", kind: "text" }, { key: "dueAt", label: "Check due", kind: "datetime" }, { key: "details", label: "Outcome and notes", kind: "textarea" }],
    note: "Vardren is not a certified lone-worker alarm and does not replace the emergency services." },
  { id: "patrol", label: "Patrol record", plural: "Patrols", prefix: "PAT", group: "control", access: "ops",
    statuses: s([["PAT-C", "Completed"], ["PAT-P", "Partially completed"], ["PAT-M", "Missed"], ["PAT-I", "Interrupted by incident"], ["PAT-A", "Aborted"], ["PAT-E", "Exception authorised"]]),
    fields: [{ key: "title", label: "Patrol route", kind: "text", required: true }, { key: "checkpoints", label: "Checkpoints completed", kind: "text", hint: "For example 3 of 5" }, { key: "startedAt", label: "Started", kind: "datetime" }, incidentRef, { key: "details", label: "Observations", kind: "textarea" }] },
  { id: "briefing", label: "Briefing", plural: "Briefings", prefix: "BRF", group: "control", access: "ops", supervisorWrites: true,
    statuses: s([["BRF-D", "Draft"], ["BRF-P", "Published"], ["BRF-X", "Withdrawn"]]),
    fields: [{ key: "title", label: "Briefing title", kind: "text", required: true }, { key: "risks", label: "Current operational risks", kind: "textarea" }, { key: "instructions", label: "Temporary instructions", kind: "textarea", required: true }, { key: "validUntil", label: "Valid until", kind: "datetime" }] },
  { id: "handover", label: "Shift handover", plural: "Handovers", prefix: "HOV", group: "control", access: "ops",
    statuses: s([["HOV-D", "Draft"], ["HOV-S", "Submitted"], ["HOV-A", "Acknowledged by incoming officer"]]), lockedFrom: ["HOV-S", "HOV-A"],
    fields: [{ key: "title", label: "Site and shift", kind: "text", required: true }, { key: "unresolved", label: "Unresolved incidents and tasks", kind: "textarea" }, { key: "equipment", label: "Equipment faults", kind: "textarea" }, { key: "other", label: "Other matters", kind: "textarea" }] },
  { id: "emergency", label: "Emergency activation", plural: "Emergency activations", prefix: "EMG", group: "control", access: "ops",
    statuses: s([["EMG-A", "Activated"], ["EMG-K", "Acknowledged by control"], ["EMG-R", "Responders on the way"], ["EMG-S", "Stood down"], ["EMG-F", "False alarm"]]),
    fields: [{ key: "title", label: "Who and where", kind: "text", required: true }, { key: "location", label: "Location", kind: "text" }, { key: "details", label: "What is happening", kind: "textarea" }, incidentRef],
    note: "Vardren does not replace 999 or a certified lone-worker alarm. Call the emergency services first, then record it here." },
  { id: "lost", label: "Lost property record", plural: "Lost property", prefix: "LPR", group: "records", access: "ops",
    statuses: s([["LPR-O", "Reported lost"], ["LPR-M", "Matched to found item"], ["LPR-R", "Returned"], ["LPR-C", "Closed"]]),
    fields: [{ key: "title", label: "Item", kind: "text", required: true }, { key: "owner", label: "Owner contact", kind: "text" }, { key: "lastSeen", label: "Where and when last seen", kind: "text" }, { key: "details", label: "Description", kind: "textarea" }] },
  { id: "found", label: "Found property record", plural: "Found property", prefix: "FPR", group: "records", access: "ops",
    statuses: s([["FPR-L", "Logged and stored"], ["FPR-M", "Matched to owner"], ["FPR-R", "Returned to owner"], ["FPR-P", "Handed to police"], ["FPR-D", "Disposed"]]),
    fields: [{ key: "title", label: "Item", kind: "text", required: true }, { key: "foundAt", label: "Where and when found", kind: "text" }, { key: "finder", label: "Found by", kind: "text" }, { key: "storage", label: "Storage location", kind: "text" }, { key: "details", label: "Description", kind: "textarea" }] },
  { id: "disclosure", label: "Disclosure package", plural: "Disclosure packages", prefix: "EXP", group: "records", access: "supervisor", supervisorWrites: true,
    statuses: s([["EXP-R", "Requested"], ["EXP-P", "Being prepared"], ["EXP-A", "Approved"], ["EXP-D", "Released"], ["EXP-X", "Withdrawn"]]),
    fields: [{ key: "title", label: "Package title", kind: "text", required: true }, { key: "recipient", label: "Recipient", kind: "text", required: true }, { key: "basis", label: "Lawful basis for disclosure", kind: "textarea", required: true }, { key: "references", label: "Records to include", kind: "textarea", hint: "One reference per line, for example INC-OCS-2026-000142" }],
    note: "The manifest lists each record with a SHA-256 hash so the recipient can confirm nothing changed. Records you cannot see are never included." },
  { id: "medical", label: "Medical report", plural: "Medical reports", prefix: "MED", group: "records", access: "medical",
    statuses: s([["MED-D", "Draft"], ["MED-S", "Submitted"], ["MED-R", "Reviewed"]]), lockedFrom: ["MED-S", "MED-R"],
    fields: [{ key: "form", label: "Form", kind: "select", options: ["MED-F01 General first aid report", "MED-F02 Patient report form", "MED-F03 Accident and injury report", "MED-F04 Ambulance handover", "MED-F05 Treatment declined record", "MED-F06 Medical equipment usage", "MED-F07 Medical event summary"], required: true }, { key: "title", label: "Summary", kind: "text", required: true }, { key: "patient", label: "Patient details", kind: "textarea" }, { key: "presentation", label: "Reported symptoms and observed injuries", kind: "textarea" }, { key: "treatment", label: "First aid provided", kind: "textarea" }, { key: "ambulance", label: "Ambulance requested and attendance", kind: "text" }, { key: "outcome", label: "Outcome and handover", kind: "textarea" }, incidentRef],
    note: "Records care provided. It gives no automated clinical decisions. Access is limited to medical responders." },
  { id: "evidence", label: "Evidence item", plural: "Evidence log", prefix: "EVD", group: "records", access: "evidence",
    statuses: s([["Acquired", "Acquired"], ["Uploaded", "Stored"], ["Verified", "Hash verified"], ["Associated", "Linked"], ["Disclosed", "Disclosed"], ["Retained", "Retained or disposed"]]),
    fields: [{ key: "type", label: "Evidence type", kind: "select", options: ["EVD-01 Photograph", "EVD-02 CCTV footage", "EVD-03 Body-worn video", "EVD-04 Audio recording", "EVD-05 Document", "EVD-06 Witness statement", "EVD-07 Transaction record", "EVD-08 Screenshot", "EVD-09 Physical exhibit record", "EVD-10 External evidence reference"], required: true }, { key: "title", label: "Description", kind: "text", required: true }, { key: "source", label: "Source", kind: "text" }, { key: "acquiredAt", label: "Acquired", kind: "datetime" }, { key: "sha256", label: "SHA-256 hash", kind: "text", hint: "Generated from a file with the hash tool" }, incidentRef],
    note: "A hash shows whether a file has changed. It does not prove the contents are authentic. Originals are never overwritten." },
  { id: "statement", label: "Witness statement", plural: "Witness statements", prefix: "WST", group: "records", access: "author-or-supervisor",
    statuses: s([["WST-D", "Draft"], ["WST-S", "Submitted"], ["WST-A", "Amended by supplementary statement"]]), lockedFrom: ["WST-S", "WST-A"],
    fields: [{ key: "title", label: "Witness", kind: "text", required: true }, { key: "statementType", label: "Statement type", kind: "select", options: ["Officer statement", "Third-party witness", "Supplementary statement", "Evidence handling"], required: true }, { key: "narrative", label: "Statement narrative", kind: "textarea", required: true }, { key: "exhibits", label: "Exhibit references", kind: "text" }, { key: "declaration", label: "Declaration confirmed by witness", kind: "select", options: ["Yes", "No"] }, incidentRef],
    note: "Not an official police statement unless the relevant authority has approved the format. Submitted statements are locked." },
  { id: "case", label: "Investigation case", plural: "Cases", prefix: "CAS", group: "records", access: "supervisor", supervisorWrites: true,
    statuses: s([["CAS-O", "Open"], ["CAS-R", "Under review"], ["CAS-C", "Closed"]]),
    fields: [{ key: "title", label: "Case title", kind: "text", required: true }, { key: "investigator", label: "Assigned investigator", kind: "text" }, { key: "linked", label: "Linked references", kind: "textarea", hint: "One reference per line" }, { key: "reviewBy", label: "Review deadline", kind: "datetime" }, { key: "outcome", label: "Outcome", kind: "textarea" }] },
  { id: "exclusion", label: "Exclusion notice", plural: "Exclusions", prefix: "EXC", group: "records", access: "security", supervisorWrites: true,
    statuses: s([["EXC-01", "Proposed"], ["EXC-02", "Awaiting approval"], ["EXC-03", "Approved"], ["EXC-04", "Notice served"], ["EXC-05", "Active"], ["EXC-06", "Suspended"], ["EXC-07", "Expired"], ["EXC-08", "Revoked"]]),
    fields: [{ key: "title", label: "Person", kind: "text", required: true }, { key: "premises", label: "Premises covered", kind: "text", required: true }, { key: "reason", label: "Documented grounds", kind: "textarea", required: true }, { key: "startsAt", label: "Effective from", kind: "datetime" }, { key: "endsAt", label: "Expires", kind: "datetime" }, { key: "service", label: "How the notice was communicated", kind: "text" }, { key: "review", label: "Review or appeal arrangements", kind: "textarea" }, incidentRef],
    note: "A private premises exclusion is not a court order or a criminal prohibition. Multi-site exclusions need lawful information-sharing arrangements." },
  { id: "request", label: "Client request", plural: "Client requests", prefix: "REQ", group: "records", access: "ops",
    statuses: s([["REQ-N", "Received"], ["REQ-A", "Assigned"], ["REQ-D", "Actioned"], ["REQ-U", "Update sent to client"], ["REQ-C", "Closed"]]),
    fields: [{ key: "title", label: "Request", kind: "text", required: true }, { key: "client", label: "Client and site", kind: "text" }, { key: "assignee", label: "Assigned to", kind: "text" }, { key: "details", label: "Details and action taken", kind: "textarea" }] },
];
export const kindById = (id: string) => registerKinds.find((kind) => kind.id === id);

export type RegisterRecord = {
  ref: string; kind: string; status: string; siteId?: string; createdAt: string; createdBy: string;
  fields: Record<string, string>;
  history: { at: string; by: string; status: string; note?: string }[];
};

/** Shared validation for the browser and the server. Returns a problem message, or null when the change is allowed. */
export function registerProblem(original: RegisterRecord | null, next: RegisterRecord): string | null {
  const kind = kindById(next.kind);
  if (!kind) return "Unknown record kind.";
  const parsed = parseReference(next.ref);
  const customRef = !parsed && /^[A-Za-z0-9][A-Za-z0-9/_.-]{3,59}$/.test(next.ref) && next.ref.split(/[-/_.]/).includes(kind.prefix);
  if (!customRef && (!parsed || parsed.type !== kind.prefix)) return `A ${kind.label.toLowerCase()} needs a ${kind.prefix} reference.`;
  if (!kind.statuses.some((status) => status.code === next.status)) return "Choose a valid status.";
  for (const field of kind.fields) {
    const value = next.fields[field.key] ?? "";
    if (field.required && !value.trim()) return `${field.label} is required.`;
    if (value.length > 20000) return `${field.label} is too long.`;
    if (field.kind === "select" && value && field.options && !field.options.includes(value)) return `${field.label} has an unknown option.`;
  }
  if (Object.keys(next.fields).some((key) => !kind.fields.some((field) => field.key === key))) return "Unknown field.";
  if (!original) return next.history.length === 1 && next.history[0].status === next.status ? null : "A new record starts with a single history entry.";
  if (original.ref !== next.ref || original.kind !== next.kind || original.createdBy !== next.createdBy || original.createdAt !== next.createdAt) return "A record's reference, type and author cannot change.";
  if (next.history.length < original.history.length || original.history.some((entry, index) => JSON.stringify(entry) !== JSON.stringify(next.history[index]))) return "History cannot be edited. Add a new entry instead.";
  if (kind.lockedFrom?.includes(original.status) && JSON.stringify(original.fields) !== JSON.stringify(next.fields)) return "This record is locked. Add a supplementary record instead.";
  if (next.status !== original.status && next.history.at(-1)?.status !== next.status) return "A status change must be recorded in the history.";
  return null;
}

/**
 * Single source of truth for who may read a register kind, used by the server
 * (enforcement) and the client (what to show). `caps` are the person's capabilities.
 */
export function registerReadable(kind: Pick<RegisterKind, "access">, caps: readonly string[], isAuthor = false) {
  const has = (cap: string) => caps.includes(cap);
  const staff = has("ops.supervise") || has("command");
  switch (kind.access) {
    case "medical": return has("medical.firstaid") || has("medical.clinical");
    case "evidence": return has("evidence");
    case "security": return staff || has("security.ops") || has("records.persons");
    case "supervisor": return staff;
    case "author-or-supervisor": return isAuthor || staff;
    default: return has("ops.core") || has("command");
  }
}
