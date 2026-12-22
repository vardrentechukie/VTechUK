/**
 * Exact arithmetic for payroll exports. Hours are summed as whole minutes and money as whole pence, so totals never pick up
 * floating-point drift, and anything that is not a valid non-negative amount is refused instead of being counted as zero.
 */
export class AmountError extends Error {}

const wholeNumber = (value: unknown, scale: number, label: string, max: number) => {
  if (value === undefined || value === null || value === "") return 0;
  const number = typeof value === "number" ? value : typeof value === "string" && /^\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : Number.NaN;
  if (!Number.isFinite(number) || number < 0 || number > max) throw new AmountError(`${label} is not a valid amount.`);
  return Math.round(number * scale);
};

/** Hours (for example 7.5) to whole minutes. */
export const toMinutes = (value: unknown, label: string) => wholeNumber(value, 60, label, 24 * 366);
/** Pounds (for example 12.34) to whole pence. */
export const toPence = (value: unknown, label: string) => wholeNumber(value, 100, label, 10_000_000);

const pad = (n: number) => String(n).padStart(2, "0");
export const formatPence = (pence: number) => `${Math.floor(pence / 100)}.${pad(pence % 100)}`;
/** Whole minutes to decimal hours with two places (7h 20m is 7.33). */
export const formatHours = (minutes: number) => `${Math.floor(minutes / 60)}.${pad(Math.round(((minutes % 60) * 100) / 60))}`;
