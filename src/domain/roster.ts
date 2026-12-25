import { addDays, fromLondon, localParts } from "./time.ts";

/**
 * Shift patterns. Pure: the browser uses it to draw a preview and the server never trusts the result, it checks every shift again.
 * A pattern is a cycle of days. Each day is a shift or a day off, and the cycle repeats for ever in both directions from its anchor date.
 */
export const shiftKinds = [["day", "Day"], ["night", "Night"], ["early", "Early"], ["late", "Late"], ["other", "Other"]] as const;
export type ShiftKind = (typeof shiftKinds)[number][0];
export const kindLabel = (k: string) => shiftKinds.find(([id]) => id === k)?.[1] ?? k;
export type Slot = { start: string; end: string; breakMinutes: number; kind: ShiftKind };
export type Cycle = readonly (Slot | null)[];
export const MAX_CYCLE = 84, MAX_RANGE_DAYS = 366, MAX_ROWS = 2000;

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
/** 1 is Monday and 7 is Sunday. */
export const isoDay = (date: string) => ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
export const mondayOf = (date: string) => addDays(date, 1 - isoDay(date));
export const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);

export const onOff = (on: number, off: number, slot: Slot): Cycle => [...Array<Slot>(on).fill(slot), ...Array<null>(off).fill(null)];
/** For example two days, two nights, four off. */
export const rotation = (blocks: readonly { days: number; slot: Slot | null }[]): Cycle => blocks.flatMap((b) => Array<Slot | null>(b.days).fill(b.slot));
/** A fixed week. It must be anchored on a Monday. */
export const weekly = (days: readonly number[], slot: Slot): Cycle => Array.from({ length: 7 }, (_, i) => (days.includes(i + 1) ? slot : null));

/** What the cycle holds on a date, before or after the anchor. `ahead` starts one person further into the cycle than another. */
export function slotOn(cycle: Cycle, anchor: string, date: string, ahead = 0): Slot | null {
  const n = cycle.length, at = (((daysBetween(anchor, date) + ahead) % n) + n) % n;
  return cycle[at];
}
/** Every working day between two dates, both included. */
export function generate(cycle: Cycle, anchor: string, from: string, to: string, ahead = 0): { date: string; slot: Slot }[] {
  if (!cycle.length || cycle.length > MAX_CYCLE) throw new RangeError(`A pattern has 1 to ${MAX_CYCLE} days`);
  if (![anchor, from, to].every(isDate)) throw new RangeError("Enter real dates");
  const days = daysBetween(from, to) + 1;
  if (days < 1) throw new RangeError("The last day is before the first");
  if (days > MAX_RANGE_DAYS) throw new RangeError("Plan up to a year at a time");
  const out: { date: string; slot: Slot }[] = [];
  for (let i = 0; i < days; i += 1) { const date = addDays(from, i), slot = slotOn(cycle, anchor, date, ahead); if (slot) out.push({ date, slot }); }
  return out;
}
/** London times on a date, as instants. An end at or before the start is the next day. Clock changes make a night an hour longer or shorter. */
export function span(date: string, start: string, end: string): { start: Date; end: Date } {
  return { start: fromLondon(date, start), end: fromLondon(end <= start ? addDays(date, 1) : date, end) };
}
export const paidMinutes = (s: { start: Date; end: Date; breakMinutes: number }) => Math.max(0, Math.round((s.end.getTime() - s.start.getTime()) / 60_000) - s.breakMinutes);
export function guessKind(start: string, end: string): ShiftKind {
  if (end <= start || start >= "18:00") return "night";
  return start < "07:00" ? "early" : start >= "12:00" ? "late" : "day";
}
/** Copies keep the day of the week, so the distance moved is always whole weeks. */
export const wholeWeeks = (from: string, to: string) => Math.round(daysBetween(from, to) / 7) * 7;

// Coverage -------------------------------------------------------------------------------------------------------------------------------

export type Requirement = { id: string; siteId: string; label: string; role: string; days: readonly number[]; from: string; to: string; headcount: number; startsOn: string; endsOn: string | null };
export type Cover = { siteId: string; role: string; start: Date; end: Date };
export type Stretch = { siteId: string; start: Date; end: Date; required: number; planned: number; /** Positive is short, negative is more than needed. */ short: number; roles: string[] };

const inForce = (r: Requirement, date: string) => r.days.includes(isoDay(date)) && r.startsOn <= date && (!r.endsOn || r.endsOn >= date);
/**
 * Compares what each site needs with who is planned, moment by moment. A need for a named role is only met by someone in that role; a need
 * with no role is met by anyone. Time when nothing is needed is left out, so an early handover is never called overstaffing.
 */
export function coverage(requirements: readonly Requirement[], planned: readonly Cover[], from: string, to: string): Stretch[] {
  const opens = fromLondon(from, "00:00").getTime(), closes = fromLondon(addDays(to, 1), "00:00").getTime(), out: Stretch[] = [];
  for (const siteId of new Set(requirements.map((r) => r.siteId))) {
    const needs: { a: number; b: number; role: string; n: number }[] = [];
    for (const r of requirements) if (r.siteId === siteId) for (let day = addDays(from, -1); day <= to; day = addDays(day, 1)) {
      if (!inForce(r, day)) continue;
      const s = span(day, r.from, r.to), a = Math.max(opens, s.start.getTime()), b = Math.min(closes, s.end.getTime());
      if (b > a) needs.push({ a, b, role: r.role, n: r.headcount });
    }
    const here = planned.filter((s) => s.siteId === siteId && s.start.getTime() < closes && s.end.getTime() > opens);
    const cuts = [...new Set([...needs.flatMap((n) => [n.a, n.b]), ...here.flatMap((s) => [s.start.getTime(), s.end.getTime()])].filter((t) => t >= opens && t <= closes))].sort((x, y) => x - y);
    for (let i = 0; i + 1 < cuts.length; i += 1) {
      const a = cuts[i], b = cuts[i + 1], now = needs.filter((n) => n.a <= a && n.b >= b), on = here.filter((s) => s.start.getTime() <= a && s.end.getTime() >= b);
      const required = now.reduce((n, x) => n + x.n, 0);
      if (!required) continue;
      const missing = [...new Set(now.map((x) => x.role).filter(Boolean))].map((role) => ({ role, n: Math.max(0, now.filter((x) => x.role === role).reduce((n, x) => n + x.n, 0) - on.filter((s) => s.role === role).length) })).filter((x) => x.n);
      const short = Math.max(required - on.length, missing.reduce((n, x) => n + x.n, 0)) || required - on.length;
      const roles = missing.map((x) => x.role), last = out.at(-1);
      if (last && last.siteId === siteId && last.end.getTime() === a && last.required === required && last.planned === on.length && last.short === short && last.roles.join() === roles.join()) last.end = new Date(b);
      else out.push({ siteId, start: new Date(a), end: new Date(b), required, planned: on.length, short, roles });
    }
  }
  return out;
}
export const coverTotals = (list: readonly Stretch[]) => list.reduce((t, s) => { const m = (s.end.getTime() - s.start.getTime()) / 60_000; t.needed += m * s.required; if (s.short > 0) t.short += m * s.short; else t.over -= m * s.short; return t; }, { needed: 0, short: 0, over: 0 });

// Attendance -----------------------------------------------------------------------------------------------------------------------------

export type Attended = { status: string; starts_at: Date; ends_at: Date; started_at: Date | null; finished_at: Date | null; worked_minutes: number | null; break_minutes: number };
export type AttendanceIssue = { rule: "late" | "early" | "no-start" | "no-finish" | "over"; message: string; minutes: number };
/** How what happened differs from the plan. `grace` minutes either way are ignored. Approved hours are settled, so their extra time is not raised again. */
export function attendanceIssues(s: Attended, now: Date, grace = 5): AttendanceIssue[] {
  const out: AttendanceIssue[] = [], gap = (a: Date, b: Date) => Math.round((a.getTime() - b.getTime()) / 60_000), settled = ["approved", "paid"].includes(s.status);
  if (["draft", "cancelled"].includes(s.status)) return out;
  if (!s.started_at) { if (now > s.starts_at && gap(now, s.starts_at) > 15) out.push({ rule: "no-start", minutes: gap(s.ends_at, s.starts_at), message: "Nobody booked on" }); return out; }
  const late = gap(s.started_at, s.starts_at);
  if (late > grace) out.push({ rule: "late", minutes: late, message: `Started ${late} minutes late` });
  if (!s.finished_at) { const past = gap(now, s.ends_at); if (!settled && past > 30) out.push({ rule: "no-finish", minutes: past, message: "Has not booked off" }); return out; }
  const early = gap(s.ends_at, s.finished_at), over = gap(s.finished_at, s.ends_at);
  if (early > grace) out.push({ rule: "early", minutes: early, message: `Left ${early} minutes early` });
  if (over > grace && !settled) out.push({ rule: "over", minutes: over, message: `Worked ${over} minutes past the end, not approved yet` });
  return out;
}
export const londonShape = (s: { start: Date; end: Date }) => ({ date: localParts(s.start).date, start: localParts(s.start).time, end: localParts(s.end).time });
