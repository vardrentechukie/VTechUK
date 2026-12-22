/**
 * Book-on and check-call rules for the live duty board. Pure functions, so the board, the officer's phone and the alert sweep agree.
 * Shift times are wall-clock times at the site (UK and Ireland), so they are turned into real instants with the site's time zone.
 */

export const DUTY_TIME_ZONE = "Europe/London";
/** Minutes after a book-on or check call is due before control is alerted. */
export const ALERT_GRACE_MINUTES = 15;
/** How early an officer may book on before the shift starts. */
export const BOOK_ON_EARLY_MINUTES = 60;

const MINUTE = 60_000;

/** The offset of a time zone from UTC, in minutes, at a given instant. */
function offsetMinutes(instant: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(instant));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return Math.round((asUtc - instant) / MINUTE);
}

/** The instant a wall-clock date and time happen in the time zone. */
export function wallClock(date: string, time: string, timeZone = DUTY_TIME_ZONE) {
  const naive = Date.parse(`${date}T${time}:00Z`);
  const first = naive - offsetMinutes(naive, timeZone) * MINUTE;
  return naive - offsetMinutes(first, timeZone) * MINUTE;
}

/** Start and end instants of a shift; a shift that ends at or before its start finishes the next day. */
export function shiftWindow(shift: { date: string; start: string; end: string }, timeZone = DUTY_TIME_ZONE) {
  const start = wallClock(shift.date, shift.start, timeZone);
  let end = wallClock(shift.date, shift.end, timeZone);
  if (end <= start) end = wallClock(new Date(Date.parse(`${shift.date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10), shift.end, timeZone);
  return { start, end };
}

/** Today's date at the site. */
export const localDate = (instant: number, timeZone = DUTY_TIME_ZONE) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(instant));

export type DutyState = "unfilled" | "upcoming" | "late" | "missed" | "on" | "check-late" | "off";
export type DutyInput = {
  date: string; start: string; end: string; employeeId: string | null; checkCallMinutes?: number | null;
  attendance?: { clockIn?: string | null; clockOut?: string | null; checkCalls?: { at: string }[] } | null;
};
export type DutyStatus = { state: DutyState; dueAt: number | null; lateMinutes: number; alert: boolean; start: number; end: number };

/**
 * Where one shift stands right now.
 *  - unfilled: nobody on it.  upcoming: not yet due.  late: past its start and not booked on.  missed: ended without a book-on.
 *  - on: booked on, nothing overdue (dueAt is the next check call, if the shift has them).  check-late: a check call is overdue.  off: booked off.
 * alert is true once something is overdue by more than the grace period.
 */
export function dutyStatus(shift: DutyInput, now: number, timeZone = DUTY_TIME_ZONE): DutyStatus {
  const { start, end } = shiftWindow(shift, timeZone);
  const base = { start, end };
  const late = (due: number) => Math.max(0, Math.floor((now - due) / MINUTE));
  if (!shift.employeeId) return { ...base, state: "unfilled", dueAt: start, lateMinutes: late(start), alert: false };
  const a = shift.attendance;
  if (!a?.clockIn) {
    if (now < start) return { ...base, state: "upcoming", dueAt: start, lateMinutes: 0, alert: false };
    return { ...base, state: now >= end ? "missed" : "late", dueAt: start, lateMinutes: late(start), alert: late(start) > ALERT_GRACE_MINUTES };
  }
  if (a.clockOut) return { ...base, state: "off", dueAt: null, lateMinutes: 0, alert: false };
  const every = Number(shift.checkCallMinutes ?? 0);
  if (!every) return { ...base, state: "on", dueAt: null, lateMinutes: 0, alert: false };
  const last = Math.max(Date.parse(a.clockIn), ...(a.checkCalls ?? []).map((call) => Date.parse(call.at)).filter(Number.isFinite));
  const due = last + every * MINUTE;
  if (due >= end) return { ...base, state: "on", dueAt: null, lateMinutes: 0, alert: false };
  if (now < due) return { ...base, state: "on", dueAt: due, lateMinutes: 0, alert: false };
  return { ...base, state: "check-late", dueAt: due, lateMinutes: late(due), alert: late(due) > ALERT_GRACE_MINUTES };
}

/** Whether an officer may book on to this shift now. */
export function bookOnProblem(shift: { date: string; start: string; end: string }, now: number, timeZone = DUTY_TIME_ZONE) {
  const { start, end } = shiftWindow(shift, timeZone);
  if (now < start - BOOK_ON_EARLY_MINUTES * MINUTE) return `You can book on from ${BOOK_ON_EARLY_MINUTES} minutes before the shift starts.`;
  if (now >= end) return "This shift has already finished.";
  return null;
}

/** Most urgent first, for the board. */
export const dutyOrder: Record<DutyState, number> = { missed: 0, late: 1, "check-late": 2, unfilled: 3, upcoming: 4, on: 5, off: 6 };
