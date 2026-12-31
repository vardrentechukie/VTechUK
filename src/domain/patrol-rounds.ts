import { addDays, fromLondon } from "./time.ts";

/**
 * Patrol rounds: "this route, every two hours, from 22:00 to 06:00". Each stretch of the round is a window in which one full patrol is due.
 * A window is done when enough of the site's checkpoints were scanned inside it (or within the grace minutes after it), and missed otherwise.
 * Times are London times, so a round keeps its clock times across the change to and from summer time.
 */
export const everyChoices = ["30 minutes", "1 hour", "2 hours", "3 hours", "4 hours", "6 hours"] as const;
const minutesOf: Record<string, number> = { "30 minutes": 30, "1 hour": 60, "2 hours": 120, "3 hours": 180, "4 hours": 240, "6 hours": 360 };
export const everyMinutes = (choice: unknown) => minutesOf[String(choice)] ?? 120;
const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const weekday = (date: string) => days[new Date(`${date}T12:00:00Z`).getUTCDay()];
const clock = (v: unknown, fallback: string) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v ?? "")) ? String(v) : fallback);

export type Round = { every: number; from: string; to: string; days: readonly string[]; grace: number };
export const roundOf = (data: Record<string, unknown>): Round => ({
  every: everyMinutes(data.every), from: clock(data.from, "00:00"), to: clock(data.to, "00:00"),
  days: Array.isArray(data.days) ? (data.days as string[]) : [], grace: Math.max(0, Math.min(120, Number(data.grace ?? 15) || 0)),
});

/** The windows of a round that start at or after `a` and before `b`. A round whose end time is not after its start runs past midnight; equal times mean all day. */
export function windows(r: Round, a: Date, b: Date): { start: Date; end: Date }[] {
  const out: { start: Date; end: Date }[] = [];
  const first = addDays(a.toISOString().slice(0, 10), -1), last = b.toISOString().slice(0, 10);
  for (let date = first; date <= last; date = addDays(date, 1)) {
    if (r.days.length && !r.days.includes(weekday(date))) continue;
    const start = fromLondon(date, r.from), end = r.to > r.from ? fromLondon(date, r.to) : fromLondon(addDays(date, 1), r.to);
    for (let s = start.getTime(); s < end.getTime(); s += r.every * 60_000) {
      const e = Math.min(s + r.every * 60_000, end.getTime());
      if (s >= a.getTime() && s < b.getTime()) out.push({ start: new Date(s), end: new Date(e) });
    }
  }
  return out.sort((x, y) => x.start.getTime() - y.start.getTime());
}

/** The window running now, or the next one, for showing an officer what is due. */
export function current(r: Round, now: Date): { start: Date; end: Date; running: boolean } | null {
  const near = windows(r, new Date(now.getTime() - 26 * 3_600_000), new Date(now.getTime() + 48 * 3_600_000));
  const on = near.find((w) => w.start <= now && now < w.end);
  if (on) return { ...on, running: true };
  const next = near.find((w) => w.start > now);
  return next ? { ...next, running: false } : null;
}
