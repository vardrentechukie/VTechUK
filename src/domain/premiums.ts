import { addDays, fromLondon, localParts } from "./time.ts";
export type Premiums = { night: number | null; weekend: number | null; holiday: number | null };
export type PremiumRules = { nightFrom: string; nightTo: string; holidays: ReadonlySet<string> };
export type PremiumLine = { label: string; percent: number; minutes: number };
/**
 * Splits one shift's paid minutes into plain time and time at a higher rate. Where two rates apply at once, only the higher one is paid.
 * Breaks and corrected hours are spread evenly across the shift, and the parts always add up to the paid minutes.
 */
export function premiumMinutes(start: Date, end: Date, paid: number, rates: Premiums, rules: PremiumRules): PremiumLine[] {
  const total = Math.round((end.getTime() - start.getTime()) / 60_000);
  if (total <= 0 || paid <= 0) return [];
  // The clock only matters where a rate can change: midnights and the ends of the night.
  const first = localParts(start).date, cuts = new Set([start.getTime(), end.getTime()]);
  for (let i = -1; i <= Math.ceil(total / 1440) + 1; i += 1) for (const t of ["00:00", rules.nightFrom, rules.nightTo]) { const at = fromLondon(addDays(first, i), t).getTime(); if (at > start.getTime() && at < end.getTime()) cuts.add(at); }
  const points = [...cuts].sort((a, b) => a - b), raw = new Map<string, { percent: number; minutes: number }>();
  for (let i = 1; i < points.length; i += 1) {
    const { date, time } = localParts(new Date(points[i - 1])), day = new Date(`${date}T00:00:00Z`).getUTCDay();
    const night = rules.nightFrom > rules.nightTo ? time >= rules.nightFrom || time < rules.nightTo : time >= rules.nightFrom && time < rules.nightTo;
    const best = ([["Bank holiday hours", rules.holidays.has(date) ? rates.holiday : null], ["Weekend hours", day === 0 || day === 6 ? rates.weekend : null], ["Night hours", night ? rates.night : null]] as [string, number | null][]).filter((x): x is [string, number] => x[1] !== null && x[1] > 100).sort((a, b) => b[1] - a[1])[0];
    if (best) { const old = raw.get(best[0]); raw.set(best[0], { percent: best[1], minutes: (old?.minutes ?? 0) + (points[i] - points[i - 1]) / 60_000 }); }
  }
  let left = paid;
  return [...raw].map(([label, r]) => { const minutes = Math.min(left, Math.round((r.minutes / total) * paid)); left -= minutes; return { label, percent: r.percent, minutes }; }).filter((x) => x.minutes > 0);
}
