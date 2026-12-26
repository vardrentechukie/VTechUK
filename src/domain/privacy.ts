import { addDays } from "./time.ts";
/** What people can ask for under UK GDPR, in the words they would use. */
export const requestKinds = { copy: "A copy of their information", correct: "Something put right", erase: "Something deleted", limit: "Stop using something for now", object: "Objects to how it is used", complaint: "A complaint about their information" } as const;
export type RequestKind = keyof typeof requestKinds;
/** The same date in the month that many months on, or the last day of that month if it is shorter. */
export function monthsAfter(day: string, months: number): string {
  const [y, m, d] = day.split("-").map(Number), first = new Date(Date.UTC(y, m - 1 + months, 1)), last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return `${first.getUTCFullYear()}-${String(first.getUTCMonth() + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}
/** A request is answered within a month. A complaint is acknowledged within 30 days, then answered without undue delay. */
export const answerBy = (kind: RequestKind, received: string) => (kind === "complaint" ? addDays(received, 30) : monthsAfter(received, 1));
export const longestBy = (received: string) => monthsAfter(received, 3);
export const risks = { unknown: "Not decided yet", unlikely: "Unlikely to harm anyone", risk: "Could harm someone", high: "Likely to seriously affect someone" } as const;
export type Risk = keyof typeof risks;
export type Breach = { found_at: Date; risk: Risk; ico_on: Date | null; told_on: string | null; closed_at: Date | null };
/** What still has to happen. The 72 hours run from when the company knew, day or night. */
export function breachDuties(b: Breach, now: Date): { text: string; late: boolean }[] {
  if (b.closed_at) return [];
  const until = new Date(+b.found_at + 72 * 3_600_000), late = now > until, out: { text: string; late: boolean }[] = [];
  if (b.risk === "unknown") out.push({ text: "Decide how likely it is to harm anyone", late });
  if ((b.risk === "risk" || b.risk === "high") && !b.ico_on) out.push({ text: "Report it to the ICO", late });
  if (b.risk === "high" && !b.told_on) out.push({ text: "Tell the people affected without delay", late });
  return out;
}
/** Words to remove: long enough to mean something, and each only once. */
export const removable = (typed: string) => [...new Set(typed.split("\n").map((x) => x.trim()).filter(Boolean))];
