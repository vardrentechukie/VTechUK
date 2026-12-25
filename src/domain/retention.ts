/** What a company can have deleted for it once it is old enough. Everything starts at "keep", and nothing goes until a week after a choice is saved. */
export const keepRules = [
  { id: "records", label: "Finished reports", hint: "Incidents, occurrences, notebooks, handovers and checks. Counted from the day it happened.", months: [12, 24, 36, 72, 84] },
  { id: "restricted", label: "Finished medical and intelligence reports", hint: "Counted from the day it happened.", months: [12, 24, 36, 72, 84] },
  { id: "intelligence", label: "People of interest, vehicles and exclusions", hint: "Counted from the day the entry was closed or its review date passed.", months: [1, 3, 6, 12, 24] },
  { id: "leavers", label: "Papers of people who have left", hint: "Licences, checks, screening, training, leave and absence. Counted from their last day. Payroll and hours stay, because tax law needs them for longer. Two years is the least, because right-to-work checks must be kept that long.", months: [24, 36, 72, 84] },
  { id: "messages", label: "Messages", hint: "Counted from the day each was sent.", months: [1, 3, 6, 12, 24] },
] as const;
export type KeepRule = (typeof keepRules)[number]["id"];
export type KeepChoices = Partial<Record<KeepRule, number>>;
export const graceDays = 7;
export const keepText = (m: number | undefined) => (!m ? "Keep until we decide" : m % 12 ? `${m} month${m === 1 ? "" : "s"}` : `${m / 12} year${m === 12 ? "" : "s"}`);
/** Only a choice that is on the list counts, whatever is stored. */
export function readChoices(value: unknown): KeepChoices {
  const v = (value ?? {}) as Record<string, unknown>;
  return Object.fromEntries(keepRules.flatMap((r) => ((r.months as readonly number[]).includes(Number(v[r.id])) ? [[r.id, Number(v[r.id])]] : [])));
}
