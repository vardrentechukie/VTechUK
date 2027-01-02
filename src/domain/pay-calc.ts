import { AmountError, toMinutes, toPence } from "./payroll-math.ts";

/**
 * Deterministic gross pay calculation for one employee in one pay run. Whole minutes and whole pence only, so the same
 * inputs always give the same answer to the penny. Nothing here is estimated by AI and nothing here calculates PAYE,
 * National Insurance, pension or student loan: those come from the payroll provider and are imported onto the payslip.
 */

/** `pay` counts towards gross pay. `reimbursement` is paid back to the employee (for example expenses). `deduction` is an agreed or authorised amount taken from pay. */
export type ElementKind = "pay" | "reimbursement" | "deduction";
export type ElementCode = "regular" | "premium" | "overtime" | "allowance" | "expense" | "deduction" | "adjustment" | "holiday";
export type Source = { collection: string; id: string; reference: string };
export type PayElement = {
  id: string;
  code: ElementCode;
  kind: ElementKind;
  label: string;
  amountPence: number;
  minutes?: number;
  ratePence?: number;
  /** Multiplier as a whole percentage: 150 is time and a half. */
  multiplierPercent?: number;
  source?: Source;
  note?: string;
};
export type Issue = { severity: "blocking" | "warning"; message: string };

export type RateRecord = { id: string; reference: string; scope: string; employeeId: string | null; role: string | null; siteId?: string | null; hourly: unknown; overtimeMultiplier: unknown; premiums?: { night: unknown; weekend: unknown; holiday: unknown }; from: string; status: string };
export type ChosenRate = { id: string; reference: string; ratePence: number; overtimePercent: number | null; premiums: { night: number | null; weekend: number | null; holiday: number | null }; scope: string; from: string };

const MAX_MULTIPLIER_PERCENT = 500;

/** Minutes x pence per hour x percentage, rounded half up once, with integer arithmetic. */
export function amountForMinutes(minutes: number, ratePence: number, multiplierPercent = 100): number {
  if (![minutes, ratePence, multiplierPercent].every((n) => Number.isSafeInteger(n) && n >= 0)) throw new AmountError("Pay inputs must be whole non-negative numbers.");
  const numerator = minutes * ratePence * multiplierPercent;
  if (!Number.isSafeInteger(numerator)) throw new AmountError("That pay amount is too large to calculate exactly.");
  const denominator = 60 * 100;
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

/** A multiplier such as 1.5 as a whole percentage (150). Returns null when none is set. */
export function multiplierPercent(value: unknown, label: string): number | null {
  if (value === undefined || value === null || value === "") return null;
  const n = typeof value === "number" ? value : typeof value === "string" && /^\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : Number.NaN;
  const percent = Math.round(n * 100);
  if (!Number.isFinite(n) || percent < 100 || percent > MAX_MULTIPLIER_PERCENT) throw new AmountError(`${label} must be between 1 and 5.`);
  return percent;
}

/**
 * Which pay rate applies to this person on this date, at this site. A person's own rate comes first; then a rate for their job title at
 * the site, then the site's rate for everyone, then a rate for their job title, then the company default. Only active rates that have
 * started are considered, and within a tier the most recently started one wins.
 */
export function pickRate(rates: readonly RateRecord[], person: { id: string; jobTitle: string | null }, on: string, siteId?: string | null): ChosenRate | null {
  const started = rates.filter((rate) => rate.status === "active" && rate.from <= on);
  const sameRole = (rate: RateRecord) => !!rate.role && !!person.jobTitle && rate.role.trim().toLowerCase() === person.jobTitle.trim().toLowerCase();
  const atSite = started.filter((rate) => rate.scope === "Site" && !!siteId && rate.siteId === siteId);
  const tiers = [
    started.filter((rate) => rate.scope === "Employee" && rate.employeeId === person.id),
    atSite.filter(sameRole),
    atSite.filter((rate) => !rate.role),
    started.filter((rate) => rate.scope === "Role" && !!rate.role && !!person.jobTitle && rate.role.trim().toLowerCase() === person.jobTitle.trim().toLowerCase()),
    started.filter((rate) => rate.scope === "Default"),
  ];
  for (const tier of tiers) {
    const pick = [...tier].sort((a, b) => b.from.localeCompare(a.from) || a.reference.localeCompare(b.reference))[0];
    if (pick) return { id: pick.id, reference: pick.reference, ratePence: toPence(pick.hourly, `Pay rate ${pick.reference}`), overtimePercent: multiplierPercent(pick.overtimeMultiplier, `Overtime multiplier on ${pick.reference}`), premiums: { night: multiplierPercent(pick.premiums?.night, `Night rate on ${pick.reference}`), weekend: multiplierPercent(pick.premiums?.weekend, `Weekend rate on ${pick.reference}`), holiday: multiplierPercent(pick.premiums?.holiday, `Bank holiday rate on ${pick.reference}`) }, scope: pick.scope, from: pick.from };
  }
  return null;
}

export type TimesheetInput = { id: string; reference: string; hours: unknown; overtimeHours: unknown };
export type PaidRecord = { id: string; reference: string; label: string; amountPence: number };
export type LineInput = {
  timesheets: readonly TimesheetInput[];
  rate: ChosenRate | null;
  /** Basic minutes paid at a higher rate. They are part of the basic hours, not on top of them. */
  premium?: readonly { label: string; percent: number; minutes: number }[];
  allowances: readonly PaidRecord[];
  expenses: readonly PaidRecord[];
  deductions: readonly PaidRecord[];
  /** Manual adjustments already on the line. They survive a recalculation. */
  adjustments: readonly PayElement[];
  newId: () => string;
};

export const kindTotals = (elements: readonly PayElement[]) => {
  const sum = (kind: ElementKind) => elements.filter((e) => e.kind === kind).reduce((total, e) => total + e.amountPence, 0);
  return { grossPence: sum("pay"), reimbursementPence: sum("reimbursement"), deductionPence: sum("deduction") };
};

/** Gross pay, reimbursements and agreed deductions for one employee, with anything that must be fixed before the run can be approved. */
export function calculateLine(input: LineInput) {
  const issues: Issue[] = [];
  let regularMinutes = 0, overtimeMinutes = 0;
  for (const sheet of input.timesheets) {
    const hours = toMinutes(sheet.hours, `Timesheet ${sheet.reference} hours`);
    const overtime = toMinutes(sheet.overtimeHours, `Timesheet ${sheet.reference} overtime hours`);
    if (overtime > hours) throw new AmountError(`Timesheet ${sheet.reference} has more overtime than total hours.`);
    regularMinutes += hours - overtime; overtimeMinutes += overtime;
  }
  const elements: PayElement[] = [];
  const source = (s: TimesheetInput) => ({ collection: "timesheets", id: s.id, reference: s.reference });
  const sheetRefs = input.timesheets.map((s) => s.reference).join(", ");
  if (regularMinutes + overtimeMinutes > 0) {
    if (!input.rate) issues.push({ severity: "blocking", message: "No active pay rate applies to this person. Add a default, role or employee rate in Pay rates." });
    else {
      const rate = input.rate;
      const higher = input.premium ?? [], plain = regularMinutes - higher.reduce((n, x) => n + x.minutes, 0);
      if (plain < 0) throw new AmountError("More hours at a higher rate than hours worked.");
      if (plain) elements.push({ id: input.newId(), code: "regular", kind: "pay", label: "Basic hours", minutes: plain, ratePence: rate.ratePence, multiplierPercent: 100, amountPence: amountForMinutes(plain, rate.ratePence), note: `Timesheets ${sheetRefs}. Rate ${rate.reference}.` });
      for (const x of higher) elements.push({ id: input.newId(), code: "premium", kind: "pay", label: x.label, minutes: x.minutes, ratePence: rate.ratePence, multiplierPercent: x.percent, amountPence: amountForMinutes(x.minutes, rate.ratePence, x.percent), note: `Timesheets ${sheetRefs}. Rate ${rate.reference}.` });
      if (overtimeMinutes) {
        if (rate.overtimePercent === null) issues.push({ severity: "warning", message: `Rate ${rate.reference} has no overtime multiplier, so overtime is paid at the basic rate.` });
        const percent = rate.overtimePercent ?? 100;
        elements.push({ id: input.newId(), code: "overtime", kind: "pay", label: "Overtime", minutes: overtimeMinutes, ratePence: rate.ratePence, multiplierPercent: percent, amountPence: amountForMinutes(overtimeMinutes, rate.ratePence, percent), note: `Timesheets ${sheetRefs}. Rate ${rate.reference}.` });
      }
    }
  }
  for (const a of input.allowances) elements.push({ id: input.newId(), code: "allowance", kind: "pay", label: a.label, amountPence: a.amountPence, source: { collection: "allowances", id: a.id, reference: a.reference } });
  for (const e of input.expenses) elements.push({ id: input.newId(), code: "expense", kind: "reimbursement", label: e.label, amountPence: e.amountPence, source: { collection: "expenses", id: e.id, reference: e.reference } });
  for (const d of input.deductions) elements.push({ id: input.newId(), code: "deduction", kind: "deduction", label: d.label, amountPence: d.amountPence, source: { collection: "deductions", id: d.id, reference: d.reference } });
  elements.push(...input.adjustments);
  const totals = kindTotals(elements);
  if (totals.deductionPence > totals.grossPence + totals.reimbursementPence) issues.push({ severity: "blocking", message: "Deductions are greater than pay before statutory deductions. Check the deductions and adjustments." });
  return { elements, issues, regularMinutes, overtimeMinutes, sources: [...input.timesheets.map(source), ...elements.flatMap((e) => (e.source ? [e.source] : []))], ...totals };
}

/** A short text that changes whenever any figure on a line changes. Used to detect that source records moved since the last calculation. */
export const fingerprint = (line: { regularMinutes: number; overtimeMinutes: number; elements: readonly PayElement[]; grossPence: number; reimbursementPence: number; deductionPence: number }) =>
  JSON.stringify([line.regularMinutes, line.overtimeMinutes, line.grossPence, line.reimbursementPence, line.deductionPence, line.elements.map((e) => [e.code, e.kind, e.label, e.amountPence, e.minutes ?? null, e.ratePence ?? null, e.multiplierPercent ?? null, e.source?.id ?? null])]);

/** Decimal pounds typed by a person ("12.50") to whole pence. Refuses more than two decimal places. */
export function poundsToPence(value: string, label: string): number {
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(value.trim())) throw new AmountError(`${label} must be an amount in pounds with at most two decimal places.`);
  const [pounds, pence = ""] = value.trim().split(".");
  return Number(pounds) * 100 + Number(pence.padEnd(2, "0"));
}

// ------------------------------------------------------------------------------------------------------------ Weekly overtime bands
export type OvertimeBand = { name: string; afterWeeklyMinutes: number; /** 125 means 1.25 times the basic rate. */ percent: number };
export type BandSegment = { name: string; minutes: number; percent: number };
/**
 * Splits one week's minutes into the basic part and each band above its threshold, in whole minutes, so the parts always add up to the total.
 * Bands are applied in order of their thresholds; a band with the same threshold as another replaces it.
 */
export function splitWeeklyOvertimeBands(totalWeeklyMinutes: number, bands: readonly OvertimeBand[]): BandSegment[] {
  const total = Math.max(0, Math.floor(totalWeeklyMinutes));
  const sorted = [...new Map([...bands].sort((a, b) => a.afterWeeklyMinutes - b.afterWeeklyMinutes).map((b) => [b.afterWeeklyMinutes, b])).values()];
  const out: BandSegment[] = [];
  let from = 0, name = "Basic", percent = 100;
  for (const b of sorted) {
    const upTo = Math.min(total, Math.max(from, b.afterWeeklyMinutes));
    if (upTo > from) out.push({ name, minutes: upTo - from, percent });
    from = Math.max(from, upTo); name = b.name; percent = b.percent;
    if (from >= total) break;
  }
  if (total > from) out.push({ name, minutes: total - from, percent });
  return out;
}

// --------------------------------------------------------------------------------------------------------------------- Holiday pay
export type HolidayBasis = "fixed" | "irregular_accrued" | "rolled_up_1207";
export const holidayBases: Record<HolidayBasis, string> = { fixed: "Fixed hours: 5.6 weeks a year", irregular_accrued: "Irregular hours: 12.07% built up", rolled_up_1207: "Irregular hours: 12.07% paid with wages (rolled-up)" };
/** Rolled-up holiday pay is lawful only for irregular-hours and part-year workers, for leave years starting on or after 1 April 2024. */
export const rolledUpWarning = "Rolled-up holiday pay is only lawful for irregular-hours and part-year workers. Do not use it for anyone with fixed hours.";
export type HolidayPay = { basis: HolidayBasis; payNowPence: number; accruedPence: number; accruedMinutes: number; note: string };
/** Holiday pay for a period's eligible pay, in whole pence and minutes. 12.07% is 5.6 weeks divided by the 46.4 weeks worked. */
export function calculateHolidayPay(grossEligiblePence: number, workedMinutes: number, basis: HolidayBasis): HolidayPay {
  const pence = Math.round((Math.max(0, grossEligiblePence) * 1207) / 10000), minutes = Math.floor((Math.max(0, workedMinutes) * 1207) / 10000);
  if (basis === "rolled_up_1207") return { basis, payNowPence: pence, accruedPence: 0, accruedMinutes: 0, note: "12.07% of eligible pay, paid with wages and shown separately on the statement." };
  if (basis === "irregular_accrued") return { basis, payNowPence: 0, accruedPence: pence, accruedMinutes: minutes, note: "12.07% of hours worked, built up to be taken as paid leave." };
  return { basis, payNowPence: 0, accruedPence: 0, accruedMinutes: 0, note: "5.6 weeks a year (28 days for five days a week), paid when leave is taken." };
}
/** A multiplier stored as a number such as 1.25, as whole percent. */
export const percentOfMultiplier = (m: unknown) => Math.round(Number(m) * 100);
/** The band minutes that fall inside one shift, given the minutes already worked earlier in the same week. Basic minutes are left out. */
export function bandShare(minutesBefore: number, shiftMinutes: number, bands: readonly OvertimeBand[]): BandSegment[] {
  const before = new Map(splitWeeklyOvertimeBands(minutesBefore, bands).map((s) => [s.name, s.minutes]));
  return splitWeeklyOvertimeBands(minutesBefore + shiftMinutes, bands).map((s) => ({ ...s, minutes: s.minutes - (before.get(s.name) ?? 0) })).filter((s) => s.minutes > 0 && s.name !== "Basic");
}
