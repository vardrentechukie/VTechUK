/**
 * Performance review rules. A review moves scheduled, in progress, completed, signed off. The employee writes a self-assessment while it is open,
 * the manager's assessment and rating are released to the employee only once the review is completed, and a rating is always a person's judgement.
 * Pure and deterministic. Nothing here rates, ranks or recommends an outcome for an individual.
 */
export const RATINGS = ["Exceeds", "Meets", "Partly meets", "Does not meet", "Not rated"] as const;
export type Rating = (typeof RATINGS)[number];
export const OPEN_STATUSES = ["scheduled", "in-progress"] as const;
export const RELEASED_STATUSES = ["completed", "signed-off"] as const;
export const isOpen = (status: string) => (OPEN_STATUSES as readonly string[]).includes(status);
export const isReleased = (status: string) => (RELEASED_STATUSES as readonly string[]).includes(status);

const filled = (v: unknown) => typeof v === "string" && v.trim().length > 0;
const dayOk = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

/** What must be on the record before it moves on. An empty list means it can move. */
export function reviewBlockers(reviewType: string, data: Record<string, unknown>, to: "completed" | "signed-off"): string[] {
  const out: string[] = [];
  if (to === "completed") {
    const informal = reviewType === "One-to-one";
    if (!informal && (!filled(data.rating) || data.rating === "Not rated")) out.push("an overall rating");
    if (!filled(data.managerAssessment)) out.push("the manager's assessment");
    if (!filled(data.actions)) out.push("agreed actions");
    if (reviewType === "Performance improvement plan" && !filled(data.objectives)) out.push("the objectives to be met");
  }
  if (to === "signed-off" && !dayOk(data.discussedOn)) out.push("the date the review was discussed with the employee");
  return out;
}

export type ReviewLite = { department: string | null; rating: string | null; status: string };
export type RatingCount = { rating: string; count: number };
export type Distribution = { total: number; rated: number; notYetComplete: number; counts: RatingCount[]; smallGroup: boolean };

export const MIN_GROUP = 5;
/** Counts only completed reviews. Groups under five are flagged so a figure cannot point at one person. */
export function distribution(reviews: ReviewLite[]): Distribution {
  const done = reviews.filter((r) => isReleased(r.status));
  const counts = RATINGS.filter((r) => r !== "Not rated").map((rating) => ({ rating, count: done.filter((r) => r.rating === rating).length }));
  const rated = counts.reduce((t, c) => t + c.count, 0);
  const smallGroup = rated < MIN_GROUP;
  // Below the minimum the breakdown is withheld here, not just hidden on screen, so it cannot point at one person.
  return { total: reviews.length, rated, notYetComplete: reviews.length - done.length, counts: smallGroup ? [] : counts, smallGroup };
}

export function byDepartment(reviews: ReviewLite[]): { department: string; distribution: Distribution }[] {
  const groups = new Map<string, ReviewLite[]>();
  for (const r of reviews) { const key = r.department?.trim() || "No department"; groups.set(key, [...(groups.get(key) ?? []), r]); }
  return [...groups].map(([department, list]) => ({ department, distribution: distribution(list) })).sort((a, b) => b.distribution.total - a.distribution.total || a.department.localeCompare(b.department, "en-GB"));
}
