/**
 * Time and attendance rules shared by the server, the mobile clock and the tests.
 * Pure functions only: no database, no clock reads unless a time is passed in.
 */

export type AttendanceEntry = { clockIn?: unknown; clockOut?: unknown; breakMinutes?: unknown; date?: unknown };

/** Longest single attendance a person can record before it needs a supervisor correction. */
export const MAX_SHIFT_MINUTES = 24 * 60;

const parse = (value: unknown) => (typeof value === "string" && value ? Date.parse(value) : Number.NaN);

/** Minutes worked for one attendance record, after the break. Null when it is incomplete or impossible. */
export function workedMinutes(entry: AttendanceEntry): number | null {
  const start = parse(entry.clockIn), end = parse(entry.clockOut);
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) return null;
  const gross = Math.round((end - start) / 60_000);
  if (gross > MAX_SHIFT_MINUTES) return null;
  const rest = Math.max(0, Math.round(Number(entry.breakMinutes ?? 0) || 0));
  return Math.max(0, gross - rest);
}

/** Why a clock-out cannot be accepted, or null when it can. */
export function clockOutProblem(clockIn: string, clockOut: string, breakMinutes: number): string | null {
  const start = Date.parse(clockIn), end = Date.parse(clockOut);
  if (Number.isNaN(start) || Number.isNaN(end)) return "The clock times are not valid.";
  if (end <= start) return "Clock-out must be after clock-in.";
  const gross = (end - start) / 60_000;
  if (gross > MAX_SHIFT_MINUTES) return "This attendance is longer than 24 hours. Ask a supervisor to correct it.";
  if (breakMinutes < 0 || breakMinutes > gross) return "The break cannot be longer than the time worked.";
  return null;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/** Number of whole weeks a period covers, counted inclusively and rounded up (a 14-day period is 2 weeks). */
export function periodWeeks(periodStart: string, periodEnd: string): number {
  const days = Math.round((Date.parse(`${periodEnd}T00:00:00Z`) - Date.parse(`${periodStart}T00:00:00Z`)) / 86_400_000) + 1;
  return Math.max(1, Math.ceil(days / 7));
}

/**
 * Summarise completed attendance into timesheet hours.
 * Overtime is time above contracted hours for the period. With no contracted hours, nothing is counted as overtime:
 * zero-hours and casual workers are paid for the hours they work, and their overtime rules come from the pay rate.
 */
export function summariseAttendance(entries: AttendanceEntry[], options: { contractedHoursPerWeek: number | null; periodStart: string; periodEnd: string }) {
  let minutes = 0, counted = 0, skipped = 0;
  for (const entry of entries) {
    const date = typeof entry.date === "string" ? entry.date : typeof entry.clockIn === "string" ? entry.clockIn.slice(0, 10) : "";
    if (date < options.periodStart || date > options.periodEnd) continue;
    const worked = workedMinutes(entry);
    if (worked === null) { skipped += 1; continue; }
    minutes += worked; counted += 1;
  }
  const hours = round2(minutes / 60);
  const contracted = options.contractedHoursPerWeek && options.contractedHoursPerWeek > 0 ? options.contractedHoursPerWeek * periodWeeks(options.periodStart, options.periodEnd) : null;
  const overtimeHours = contracted === null ? 0 : round2(Math.max(0, hours - contracted));
  return { hours, overtimeHours, entries: counted, skipped };
}

/** Straight-line distance in metres between two coordinates (haversine). */
export function distanceMetres(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (deg: number) => (deg * Math.PI) / 180, earth = 6_371_000;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * earth * Math.asin(Math.min(1, Math.sqrt(h))));
}
