/**
 * Lone-worker timing. Pure rules: no I/O.
 * A check-in is due at `dueAt`. It becomes overdue once `now` passes `dueAt`.
 */
export function nextDueAt(checkedInAt: Date, intervalMinutes: number): Date {
  if (!Number.isInteger(intervalMinutes) || intervalMinutes < 5 || intervalMinutes > 720) {
    throw new RangeError("Check-in interval must be a whole number of minutes between 5 and 720");
  }
  return new Date(checkedInAt.getTime() + intervalMinutes * 60_000);
}

export function isOverdue(dueAt: Date, now: Date): boolean {
  return now.getTime() > dueAt.getTime();
}

/** Whole minutes until the check is due. Negative once overdue. */
export function minutesUntilDue(dueAt: Date, now: Date): number {
  return Math.floor((dueAt.getTime() - now.getTime()) / 60_000);
}

/** Urgency for the control board: overdue first, then the nearest due time. */
export function urgencyRank(dueAt: Date | null, now: Date): number {
  if (!dueAt) return Number.MAX_SAFE_INTEGER;
  return isOverdue(dueAt, now) ? -1_000_000 + dueAt.getTime() / 60_000 : dueAt.getTime();
}
