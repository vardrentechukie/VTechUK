/**
 * Annual leave entitlement for the UK. Pure and deterministic; no AI is involved in any figure.
 * Statutory minimum is 5.6 weeks (28 days for a five-day week) including bank holidays. A contract may give more.
 * Workers with irregular hours accrue 12.07% of hours worked (the statutory method). Leave-year dates are ISO calendar days.
 */
export const STATUTORY_WEEKS = 5.6;
export const IRREGULAR_ACCRUAL = 0.1207;
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;

const DAY = 86_400_000;
const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const valid = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(day(v));
const round1 = (n: number) => Math.round(n * 10) / 10;

export const monthNumber = (name: unknown): number => { const i = MONTHS.indexOf(String(name) as (typeof MONTHS)[number]); return i === -1 ? 1 : i + 1; };

/** The leave year that contains `on`, for a year that starts on the first of `startMonth` (1 to 12). */
export function leaveYear(on: string, startMonth = 1): { start: string; end: string; label: string } {
  if (!valid(on)) throw new Error("A calendar day is needed.");
  const m = Math.min(12, Math.max(1, Math.trunc(startMonth)));
  const y = Number(on.slice(0, 4)), month = Number(on.slice(5, 7));
  const startYear = month >= m ? y : y - 1;
  const start = `${startYear}-${String(m).padStart(2, "0")}-01`;
  const end = iso(Date.UTC(startYear + 1, m - 1, 1) - DAY);
  return { start, end, label: m === 1 ? String(startYear) : `${startYear}/${String((startYear + 1) % 100).padStart(2, "0")}` };
}

const days = (from: string, to: string) => Math.max(0, Math.round((day(to) - day(from)) / DAY) + 1);

export type EntitlementInput = {
  year: { start: string; end: string };
  weeklyHours: number; holidayWeeks?: number; extraHours?: number;
  employmentStart?: string | null; employmentEnd?: string | null;
  /** Set for irregular-hours and zero-hours workers: hours actually worked so far in the leave year. */
  irregularHoursWorked?: number | null;
};
export type Entitlement = { hours: number; basis: string };

export function entitlement(input: EntitlementInput): Entitlement {
  const extra = input.extraHours ?? 0;
  if (input.irregularHoursWorked !== null && input.irregularHoursWorked !== undefined) {
    const hours = round1(input.irregularHoursWorked * IRREGULAR_ACCRUAL + extra);
    return { hours, basis: `12.07% of ${round1(input.irregularHoursWorked)} hours worked this leave year (statutory method for irregular hours)` };
  }
  const weeks = Math.max(STATUTORY_WEEKS, input.holidayWeeks ?? STATUTORY_WEEKS);
  const total = days(input.year.start, input.year.end);
  const from = valid(input.employmentStart) && input.employmentStart > input.year.start ? input.employmentStart : input.year.start;
  const to = valid(input.employmentEnd) && input.employmentEnd < input.year.end ? input.employmentEnd : input.year.end;
  const employed = to >= from ? days(from, to) : 0;
  const fraction = employed / total;
  const full = input.weeklyHours * weeks;
  const hours = round1(full * fraction + extra);
  return { hours, basis: `${weeks} weeks at ${input.weeklyHours} hours a week${fraction < 1 ? `, pro rata for ${employed} of ${total} days employed` : ""}${extra ? `, plus ${extra} extra hours` : ""}` };
}

/** The share of a leave request that falls inside a leave year, by calendar days. */
export function hoursInYear(request: { startDate: string; endDate: string; hours: number }, year: { start: string; end: string }): number {
  if (!valid(request.startDate) || !valid(request.endDate) || request.endDate < request.startDate) return 0;
  const from = request.startDate > year.start ? request.startDate : year.start;
  const to = request.endDate < year.end ? request.endDate : year.end;
  if (to < from) return 0;
  return round1(request.hours * (days(from, to) / days(request.startDate, request.endDate)));
}

export type LeaveBalance = { leaveYearStart: string; leaveYearEnd: string; year: string; entitlementHours: number; approvedHours: number; pendingHours: number; remainingHours: number; basis: string; note: string };

export function leaveBalance(input: EntitlementInput & { label: string; requests: { status: string; startDate: string; endDate: string; hours: number }[] }): LeaveBalance {
  const ent = entitlement(input);
  const sum = (status: string) => round1(input.requests.filter((r) => r.status === status).reduce((t, r) => t + hoursInYear(r, input.year), 0));
  const approved = sum("approved"), pending = sum("submitted");
  return {
    leaveYearStart: input.year.start, leaveYearEnd: input.year.end, year: input.label, entitlementHours: ent.hours, approvedHours: approved, pendingHours: pending,
    remainingHours: round1(ent.hours - approved - pending), basis: ent.basis,
    note: "Calculated from your contract and the statutory minimum. Bank holidays are included in the entitlement. Your contract and company policy take precedence.",
  };
}
