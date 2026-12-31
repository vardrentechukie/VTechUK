/** London wall-clock helpers. Shifts are planned in local time and stored as instants, so clock changes are handled once, here. */
const zone = "Europe/London";
const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export function localParts(at: Date): { date: string; time: string } {
  const p = Object.fromEntries(parts.formatToParts(at).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
export function fromLondon(date: string, time: string): Date {
  const guess = new Date(`${date}T${time}:00Z`);
  const shown = localParts(guess);
  return new Date(2 * guess.getTime() - Date.parse(`${shown.date}T${shown.time}:00Z`));
}
export const addDays = (date: string, days: number) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
export const dayText = (at: Date | string) => new Date(at).toLocaleDateString("en-GB", { timeZone: zone, weekday: "short", day: "numeric", month: "short" });
export const timeText = (at: Date | string) => new Date(at).toLocaleTimeString("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit" });
export const whenText = (at: Date | string) => `${dayText(at)}, ${timeText(at)}`;
export const dateText = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
export const hoursText = (minutes: number) => `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
/** "4 min", "2 h 10 min", "3 days". For how long something has been waiting. */
export function spanText(ms: number): string {
  const m = Math.floor(Math.abs(ms) / 60_000);
  return m < 1 ? "under a minute" : m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${Math.floor(m / 1440)} day${m < 2880 ? "" : "s"}`;
}
/** Between 21:00 and 07:00 in London, the moment the quiet ends. Otherwise null. */
/** A person's own quiet hours, "22:00" to "07:00" style, which may run past midnight. Returns when they end, or null outside them. */
export function quietWindowEnd(at: Date, from: string | null, to: string | null): Date | null {
  if (!from || !to || from === to) return null;
  const { date, time } = localParts(at), f = from.slice(0, 5), t = to.slice(0, 5);
  if (f < t) return time >= f && time < t ? fromLondon(date, t) : null;
  return time >= f ? fromLondon(addDays(date, 1), t) : time < t ? fromLondon(date, t) : null;
}
export function quietUntil(at: Date): Date | null {
  const { date, time } = localParts(at);
  return time >= "21:00" ? fromLondon(addDays(date, 1), "07:00") : time < "07:00" ? fromLondon(date, "07:00") : null;
}
