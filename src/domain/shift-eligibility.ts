/**
 * Shift eligibility rules. Pure and deterministic: no database and no AI. The server loads the records and passes them in.
 * Times are wall-clock "HH:MM" on an ISO date, treated as one continuous timeline (daylight-saving shifts are handled by the roster's own dates).
 */
export type Conflict = { rule: string; message: string; blocking: boolean };
export type ShiftLike = { date?: unknown; start?: unknown; end?: unknown; breakMinutes?: unknown; qualifications?: unknown };
export type WorkingTimeRules = { minRestHours: number; weeklyHoursLimit: number; maxShiftHours?: number };

const DAY = 86_400_000;
const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
const dayName = (date: string) => ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][new Date(`${date}T00:00:00Z`).getUTCDay()];

/** Start and end of a shift in milliseconds. A shift that ends at or before its start runs past midnight. */
export function shiftSpan(date: string, start: string, end: string): readonly [number, number] {
  const from = Date.parse(`${date}T${start}:00Z`);
  let to = Date.parse(`${date}T${end}:00Z`);
  if (minutes(end) <= minutes(start)) to += DAY;
  return [from, to];
}
const spanOf = (shift: ShiftLike) => shiftSpan(String(shift.date), String(shift.start ?? "00:00"), String(shift.end ?? "00:00"));

/** Paid hours in a shift, after the unpaid break. */
export function shiftHours(shift: ShiftLike): number {
  const [a, b] = shiftSpan("2000-01-01", String(shift.start ?? "00:00"), String(shift.end ?? "00:00"));
  return Math.max(0, (b - a) / 3_600_000 - Number(shift.breakMinutes ?? 0) / 60);
}

/** Overlap, rest period and rolling seven-day hours against the person's other shifts. */
export function timeConflicts(shift: ShiftLike, others: readonly ShiftLike[], rules: WorkingTimeRules): Conflict[] {
  const out: Conflict[] = [];
  const [from, to] = spanOf(shift);
  const restMs = rules.minRestHours * 3_600_000;
  let rest = false, overlap = false;
  for (const other of others) {
    const [a, b] = spanOf(other);
    if (a < to && b > from) overlap = true;
    else if ((a >= to && a - to < restMs) || (b <= from && from - b < restMs)) rest = true;
  }
  if (overlap) out.push({ rule: "overlap", message: "This person already has a shift that overlaps.", blocking: true });
  if (rest) out.push({ rule: "rest", message: `Less than ${rules.minRestHours} hours' rest between shifts.`, blocking: false });
  const weekStart = from - 6 * DAY;
  const week = others.filter((other) => { const [a] = spanOf(other); return a >= weekStart && a <= to; }).reduce((sum, other) => sum + shiftHours(other), 0) + shiftHours(shift);
  if (week > rules.weeklyHoursLimit) out.push({ rule: "weekly-hours", message: `This takes the person to ${week.toFixed(1)} hours in 7 days, above your ${rules.weeklyHoursLimit}-hour limit unless they have opted out.`, blocking: false });
  const length = shiftHours({ start: shift.start, end: shift.end });
  if (rules.maxShiftHours && length > rules.maxShiftHours) out.push({ rule: "shift-length", message: `This shift is ${length.toFixed(1)} hours, longer than your ${rules.maxShiftHours}-hour limit.`, blocking: false });
  return out;
}

export type AvailabilityLike = { days?: unknown; earliest?: unknown; latest?: unknown; from?: unknown; until?: unknown };

/**
 * Availability is a stated preference, so a mismatch warns and is recorded when overridden; it never blocks.
 * No availability record means no restriction. Only a record whose dates cover the shift date applies.
 */
export function availabilityConflicts(shift: ShiftLike, records: readonly AvailabilityLike[]): Conflict[] {
  const date = String(shift.date ?? "");
  if (!date) return [];
  const applying = records.filter((record) => (!record.from || String(record.from) <= date) && (!record.until || String(record.until) >= date));
  if (!applying.length) return [];
  const start = String(shift.start ?? "00:00"), end = String(shift.end ?? "00:00");
  const overnight = minutes(end) <= minutes(start);
  const fits = applying.some((record) => {
    const days = Array.isArray(record.days) ? record.days as string[] : [];
    if (days.length && !days.includes(dayName(date))) return false;
    if (record.earliest && start < String(record.earliest)) return false;
    // A latest finish is a time of day on the same date, so an overnight shift can only fit when no latest finish is set.
    if (record.latest && (overnight || end > String(record.latest))) return false;
    return true;
  });
  return fits ? [] : [{ rule: "availability", message: "This is outside the availability this person has given.", blocking: false }];
}

/**
 * A person who has not completed the induction for a site (or whose induction is out of date) warns the scheduler.
 * `inductions` are the person's induction records for this site only. Sites that record no inductions at all are not checked.
 */
export function inductionConflict(siteHasInductions: boolean, inductions: readonly { status: string }[]): Conflict[] {
  if (!siteHasInductions) return [];
  return inductions.some((record) => record.status === "completed") ? [] : [{ rule: "induction", message: "This person has no current induction for this site.", blocking: false }];
}

/** Shift claims: officers ask for an open shift and a scheduler picks. */
export type Claim = { employeeId: string; at: string; warnings?: string[] };
export const claimsOf = (data: Record<string, unknown>): Claim[] => (Array.isArray(data.claims) ? (data.claims as Claim[]).filter((claim) => claim && typeof claim.employeeId === "string") : []);
export function withClaim(data: Record<string, unknown>, claim: Claim): Record<string, unknown> {
  return { ...data, claims: [...claimsOf(data).filter((existing) => existing.employeeId !== claim.employeeId), claim] };
}
export function withoutClaim(data: Record<string, unknown>, employeeId: string): Record<string, unknown> {
  const claims = claimsOf(data).filter((claim) => claim.employeeId !== employeeId);
  const { claims: _old, ...rest } = data; void _old;
  return claims.length ? { ...rest, claims } : rest;
}
export function withoutClaims(data: Record<string, unknown>): Record<string, unknown> { const { claims: _old, ...rest } = data; void _old; return rest; }
