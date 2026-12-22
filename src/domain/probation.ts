/** Probation tracking from a contract's probation end date. A review is due before the period ends; ending it without one is flagged. */
export type ProbationState = "overdue" | "due-soon" | "upcoming" | "reviewed";
export const DUE_SOON_DAYS = 30;
const DAY = 86_400_000;
const valid = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

export function probationState(probationEnd: string, asOf: string, reviewDone: boolean): { state: ProbationState; daysLeft: number } {
  if (!valid(probationEnd) || !valid(asOf)) throw new Error("Calendar days are needed.");
  const daysLeft = Math.round((Date.parse(`${probationEnd}T00:00:00Z`) - Date.parse(`${asOf}T00:00:00Z`)) / DAY);
  if (reviewDone) return { state: "reviewed", daysLeft };
  return { state: daysLeft < 0 ? "overdue" : daysLeft <= DUE_SOON_DAYS ? "due-soon" : "upcoming", daysLeft };
}
