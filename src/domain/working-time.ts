import { localParts } from "./time.ts";
import type { Conflict } from "./shift-eligibility.ts";

/**
 * The Working Time Regulations 1998 as they apply to a rota. Pure rules.
 *
 * Weekly limit (reg. 4): 48 hours on average over 17 weeks, unless the person has opted out in writing. Night limit (reg. 6): 8 hours in 24 on
 * average, which with one rest day a week is the same 48 hours, and nobody can opt out of it.
 * Guards whose post needs a permanent presence (reg. 21) are averaged over 26 weeks, and the night, daily rest and weekly rest limits do not
 * apply to them. They are owed equivalent rest instead (reg. 24). So rest is always a warning here, never a block.
 */
export type Worked = { start: Date; end: Date; breakMinutes: number };
export type WorkingTimeFacts = { permanentPresence: boolean; optedOut: boolean; /** Days of approved leave inside the averaging period. */ leaveDays: number };
const HOUR = 3_600_000, WEEK = 7 * 24 * HOUR;
export const averagingWeeks = (permanentPresence: boolean) => (permanentPresence ? 26 : 17);
const hours = (s: Worked) => Math.max(0, (s.end.getTime() - s.start.getTime()) / HOUR - s.breakMinutes / 60);

/** Hours of a shift between 23:00 and 06:00. */
export function nightHours(s: Worked): number {
  const [h, m] = localParts(s.start).time.split(":").map(Number);
  const from = h + m / 60, to = from + (s.end.getTime() - s.start.getTime()) / HOUR;
  const overlap = (a: number, b: number) => Math.max(0, Math.min(to, b) - Math.max(from, a));
  return overlap(0, 6) + overlap(23, 30) + overlap(47, 54);
}

export function workingTimeConflicts(shift: Worked, others: readonly Worked[], facts: WorkingTimeFacts): Conflict[] {
  const out: Conflict[] = [];
  const weeks = averagingWeeks(facts.permanentPresence), opens = shift.end.getTime() - weeks * WEEK;
  const inside = [...others.filter((o) => o.start.getTime() >= opens && o.start < shift.end), shift];
  const first = Math.min(...inside.map((s) => s.start.getTime())), known = Math.ceil((shift.end.getTime() - first) / WEEK);
  const settled = known >= weeks - 1;
  // Until the period has filled up, what is already planned ahead counts too. Otherwise the first block of a lawful pattern looks like overwork.
  const plan = settled ? inside : [...others.filter((o) => o.start.getTime() >= opens && o.start.getTime() < first + weeks * WEEK), shift], last = Math.max(...plan.map((s) => s.end.getTime()));
  const span = settled ? Math.min(weeks, known) : Math.min(weeks, Math.ceil((last - first) / WEEK));
  const average = plan.reduce((n, s) => n + hours(s), 0) / Math.max(1, span - facts.leaveDays / 7);
  const nightWorker = !facts.permanentPresence && inside.filter((s) => nightHours(s) >= 3).length * 2 > inside.length;
  if (average > 48 && (nightWorker || !facts.optedOut)) {
    const why = nightWorker ? "They work mostly nights, and nobody can opt out of the night limit." : "They have not signed an opt-out.";
    // Too little history makes a jumpy average, so until the period has filled up it warns and does not block.
    out.push({ rule: "average-hours", blocking: settled, message: `This takes them to an average of ${average.toFixed(1)} hours a week${settled ? ` over ${weeks} weeks` : " as planned so far"}, above the legal 48. ${why}` });
  }
  // Weekly rest: 24 hours clear in 7 days, or in 14 days either two such breaks or one of 48 hours.
  const near = [...others.filter((o) => o.end.getTime() > shift.end.getTime() - 2 * WEEK && o.start < shift.end), shift].sort((a, b) => a.start.getTime() - b.start.getTime());
  let cursor = shift.end.getTime() - 2 * WEEK, days = 0, rested = false;
  for (const s of near) { const gap = (s.start.getTime() - cursor) / HOUR; if (gap >= 24) { days += Math.floor(gap / 24); if (s.start.getTime() > shift.end.getTime() - WEEK) rested = true; } cursor = Math.max(cursor, s.end.getTime()); }
  if (days < 2 && !rested) out.push({ rule: "weekly-rest", blocking: false, message: "They have not had a full day off in the last week. Plan equivalent rest." });
  return out;
}
/** Hours already planned in the same Monday-to-Sunday week, for people whose right to work limits them. */
export const weekHours = (shifts: readonly Worked[], monday: Date): number => shifts.filter((s) => s.start >= monday && s.start.getTime() < monday.getTime() + WEEK).reduce((n, s) => n + hours(s), 0);
