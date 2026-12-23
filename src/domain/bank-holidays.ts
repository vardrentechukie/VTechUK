import { addDays } from "./time.ts";
export const regions = [["england-and-wales", "England and Wales"], ["scotland", "Scotland"], ["northern-ireland", "Northern Ireland"]] as const;
export type Region = (typeof regions)[number][0];
const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
/** Easter Sunday, by the anonymous Gregorian method. */
function easter(y: number): string {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30, l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
  return `${y}-${String(Math.floor(n / 31)).padStart(2, "0")}-${String((n % 31) + 1).padStart(2, "0")}`;
}
const firstMonday = (y: number, m: string) => { const d = `${y}-${m}-01`; return addDays(d, (8 - weekday(d)) % 7); };
const lastMonday = (y: number, m: string, end: number) => { const d = `${y}-${m}-${end}`; return addDays(d, -((weekday(d) + 6) % 7)); };
/** A holiday at a weekend moves to the next working day. */
const moved = (d: string, sunday = 1) => addDays(d, weekday(d) === 6 ? 2 : weekday(d) === 0 ? sunday : 0);
/** The regular bank holidays. One-off ones, such as for a coronation, cannot be worked out and are added in Settings. */
export function bankHolidays(year: number, region: Region): string[] {
  const e = easter(year), scot = region === "scotland", ni = region === "northern-ireland";
  return [...new Set([moved(`${year}-01-01`, scot ? 2 : 1), ...(scot ? [moved(`${year}-01-02`, 2)] : []), ...(ni ? [moved(`${year}-03-17`)] : []), addDays(e, -2), ...(scot ? [] : [addDays(e, 1)]), firstMonday(year, "05"), lastMonday(year, "05", 31), ...(ni ? [moved(`${year}-07-12`)] : []), scot ? firstMonday(year, "08") : lastMonday(year, "08", 31), ...(scot ? [moved(`${year}-11-30`)] : []), moved(`${year}-12-25`, 2), moved(`${year}-12-26`, 2)])].sort();
}
