/** Record lifecycle. Pure rules. Anything not listed is refused. */
export const recordStatuses = ["draft", "pending", "active", "overdue", "approved", "rejected", "resolved", "locked", "archived", "failed"] as const;
export type RecordStatus = (typeof recordStatuses)[number];
type By = "author" | "reviewer" | "controller" | "system";
export type Transition = { from: RecordStatus; to: RecordStatus; by: By; label: string; confirm?: string };

export const transitions: readonly Transition[] = [
  { from: "draft", to: "pending", by: "author", label: "Submit for review" },
  { from: "rejected", to: "pending", by: "author", label: "Submit again" },
  { from: "pending", to: "approved", by: "reviewer", label: "Approve", confirm: "Approving records that you have checked this and accept it as accurate." },
  { from: "pending", to: "rejected", by: "reviewer", label: "Send back" },
  { from: "approved", to: "locked", by: "reviewer", label: "Close and lock", confirm: "Closing locks this record. Later corrections are kept as separate versions." },
  { from: "resolved", to: "locked", by: "reviewer", label: "Close and lock", confirm: "Closing locks this record. Later corrections are kept as separate versions." },
  { from: "locked", to: "archived", by: "reviewer", label: "Archive", confirm: "Archiving takes this record out of everyday lists. It is kept, not deleted." },
  { from: "active", to: "overdue", by: "system", label: "Overdue" },
  ...(["active", "overdue"] as const).flatMap((from) => (["author", "controller"] as const).map((by) => ({ from, to: "resolved" as const, by, label: "Mark as safe and close" }))),
];

export type Actor = { isAuthor: boolean; canReview: boolean; canControl: boolean };

/** Moves this person may make. A reviewer never reviews their own record: it takes a second person. */
export function movesFor(from: RecordStatus, actor: Actor): Transition[] {
  const seen = new Set<string>();
  return transitions.filter((t) => {
    const ok = t.from === from && ((t.by === "author" && actor.isAuthor) || (t.by === "reviewer" && actor.canReview && !actor.isAuthor) || (t.by === "controller" && actor.canControl));
    if (!ok || seen.has(t.to)) return false;
    seen.add(t.to);
    return true;
  });
}

export const isFinal = (status: RecordStatus): boolean => status === "locked" || status === "archived";
