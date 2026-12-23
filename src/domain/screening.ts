import { addDays } from "./time.ts";
/** BS 7858 asks for a verified history of the five years before screening began, with no unexplained gap of more than 31 days. */
export const screeningYears = 5, longestGap = 31;
export type Period = { from: string; to: string };
export const historyStarts = (startedOn: string, laterStart?: string): string => { const five = `${Number(startedOn.slice(0, 4)) - screeningYears}${startedOn.slice(4)}`.replace(/-02-29$/, "-03-01"); return laterStart && laterStart > five ? laterStart : five; };
/** Stretches of more than 31 days that no entry covers. */
export function historyGaps(entries: readonly Period[], from: string, to: string): (Period & { days: number })[] {
  const out: (Period & { days: number })[] = [];
  let next = from;
  const look = (until: string) => { const days = Math.round((Date.parse(until) - Date.parse(next)) / 86_400_000); if (days > longestGap) out.push({ from: next, to: addDays(until, -1), days }); };
  for (const e of [...entries].sort((a, b) => a.from.localeCompare(b.from))) {
    if (e.to < next || e.from >= to) continue;
    look(e.from);
    if (addDays(e.to, 1) > next) next = addDays(e.to, 1);
  }
  if (next < to) look(to);
  return out;
}
