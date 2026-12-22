/**
 * Record lifecycle. Pure rules: no I/O.
 * Locked information is never overwritten: corrections are new versions (see amendRecord in the server layer).
 */
export const recordStatuses = [
  "draft",
  "pending",
  "active",
  "overdue",
  "approved",
  "rejected",
  "resolved",
  "locked",
  "archived",
  "failed",
] as const;
export type RecordStatus = (typeof recordStatuses)[number];

export type Transition = { from: RecordStatus; to: RecordStatus; by: "author" | "reviewer" | "system" };

/** Every move the system allows. Anything not listed is refused. */
export const transitions: readonly Transition[] = [
  { from: "draft", to: "pending", by: "author" },
  { from: "pending", to: "approved", by: "reviewer" },
  { from: "pending", to: "rejected", by: "reviewer" },
  { from: "rejected", to: "draft", by: "author" },
  { from: "approved", to: "locked", by: "reviewer" },
  { from: "active", to: "overdue", by: "system" },
  { from: "overdue", to: "resolved", by: "author" },
  { from: "active", to: "resolved", by: "author" },
  { from: "resolved", to: "locked", by: "reviewer" },
  { from: "locked", to: "archived", by: "reviewer" },
];

export function allowedTransition(from: RecordStatus, to: RecordStatus, by: Transition["by"]): boolean {
  return transitions.some((t) => t.from === from && t.to === to && t.by === by);
}

/** Records in these states are treated as final: amendments create a version and the state stays put. */
export function isFinal(status: RecordStatus): boolean {
  return status === "locked" || status === "archived";
}
