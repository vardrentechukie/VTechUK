/** What a company can have deleted for it once it is old enough. Everything starts at "keep", and nothing goes until a week after a choice is saved. */
export const keepRules = [
  { id: "records", label: "Finished reports", hint: "Incidents, occurrences, notebooks, handovers and checks. Counted from the day it happened.", months: [12, 24, 36, 72, 84] },
  { id: "restricted", label: "Finished medical and intelligence reports", hint: "Counted from the day it happened.", months: [12, 24, 36, 72, 84] },
  { id: "intelligence", label: "People of interest, vehicles and exclusions", hint: "Counted from the day the entry was closed or its review date passed.", months: [1, 3, 6, 12, 24] },
  { id: "leavers", label: "Papers of people who have left", hint: "Licences, checks, screening, training, leave and absence. Counted from their last day. Payroll and hours stay, because tax law needs them for longer. Two years is the least, because right-to-work checks must be kept that long.", months: [24, 36, 72, 84] },
  { id: "messages", label: "Messages", hint: "Counted from the day each was sent.", months: [1, 3, 6, 12, 24] },
  { id: "fm_logs", label: "Facilities logs", hint: "Closed work orders, closed permits to work and water temperature readings. Counted from when each was closed or taken. The asbestos and COSHH registers are never deleted here: exposure records can need keeping for 40 years.", months: [72, 120, 480] },
] as const;
/** Kept whatever is chosen above, because they are the proof that the law was followed. */
export const fixedKeeping = [
  { id: "dp_acks", label: "Data protection notice acknowledgements", months: 72, why: "At least six years, as evidence of who was told what, and when." },
  { id: "dp_requests", label: "Subject access requests and complaints", months: 72, why: "Kept to show each was answered properly." },
  { id: "dp_breaches", label: "Personal data breaches", months: 72, why: "UK GDPR article 33(5) requires a record of every breach." },
  { id: "statutory", label: "Asbestos and COSHH registers", months: 480, why: "Exposure records can be needed for 40 years." },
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
