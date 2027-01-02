import { toCsv } from "./csv-out.ts";
import { addDays } from "./time.ts";

/** Invoice arithmetic. Whole pence and hundredths of an hour, so the lines always add up to the total printed under them. */
export type InvoiceLine = { text: string; /** Hundredths: 7.33 hours is 733. */ quantity: number; unit: "hours" | "each"; pence: number; site?: string };
export type Party = { name: string; address: string; vatNumber: string; companyNumber: string; payment: string; email: string };
export const lineTotal = (l: InvoiceLine) => Math.round((l.quantity * l.pence) / 100);
export const hundredths = (minutes: number) => Math.round((minutes * 100) / 60);
export const quantityText = (l: InvoiceLine) => (l.quantity % 100 ? (l.quantity / 100).toFixed(2) : String(l.quantity / 100));
export function totals(lines: readonly InvoiceLine[], vatPercent: number) {
  const net = lines.reduce((n, l) => n + lineTotal(l), 0), vat = Math.round((net * Math.round(vatPercent * 100)) / 10_000);
  return { net, vat, total: net + vat };
}
export const vatRates = [["20", "20%"], ["5", "5%"], ["0", "0%, zero-rated"], ["none", "No VAT: we are not registered"]] as const;
export type VatChoice = (typeof vatRates)[number][0];
export const percentOf = (v: VatChoice) => (v === "none" ? 0 : Number(v));
export const dueDate = (issued: string, days: number) => addDays(issued, days);
export type InvoiceStatus = "draft" | "issued" | "paid" | "credited" | "dropped";
export const invoiceStates: Record<InvoiceStatus | "late", [string, string]> = { draft: ["Draft", ""], issued: ["Waiting for payment", "warn"], late: ["Overdue", "bad"], paid: ["Paid", "good"], credited: ["Credited", ""], dropped: ["Discarded", ""] };
export const stateOf = (i: { status: InvoiceStatus; due_on: string | null }, today: string) => (i.status === "issued" && i.due_on && i.due_on < today ? "late" : i.status);

const uk = (d: string) => d.split("-").reverse().join("/"), taxes: Record<string, string> = { "20": "20% (VAT on Income)", "5": "5% (VAT on Income)", "0": "Zero Rated Income", none: "No VAT" };
export type XeroRow = { number: string; client: string; email: string; po: string; issued: string; due: string; vat: VatChoice; lines: (InvoiceLine & { account?: string; tracking?: string })[] };
/** Xero's own sales invoice template, column for column. */
export const xeroCsv = (list: readonly XeroRow[], account: string) => toCsv(["*ContactName", "EmailAddress", "*InvoiceNumber", "Reference", "*InvoiceDate", "*DueDate", "*Description", "*Quantity", "*UnitAmount", "*AccountCode", "*TaxType", "Currency", "TrackingName1", "TrackingOption1"],
  list.flatMap((i) => i.lines.map((l) => [i.client, i.email, i.number, i.po, uk(i.issued), uk(i.due), l.text, l.quantity / 100, (l.pence / 100).toFixed(2), l.account || account, taxes[i.vat], "GBP", l.tracking ? "Cost centre" : "", l.tracking ?? ""])));

// ---------------------------------------------------------------------------------------------------------------- Billing rules
export type ChargeRate = { hourlyPence: number; nightPercent: number; weekendPercent: number; holidayPercent: number; overtimePercent: number; calloutFlatPence: number };
export type BillableMinutes = { minutes: number; holiday?: number; overtime?: number; night?: number; weekend?: number; callout?: boolean };
const pricePart = (minutes: number, hourlyPence: number, percent: number) => Math.round((minutes * hourlyPence * percent) / 6000);
/**
 * What a shift is charged at. Each minute takes one enhancement only, the first that applies of bank holiday, overtime, night, weekend, so
 * nothing is charged twice. Whole pence; a call-out fee is added once.
 */
export function priceBillableShift(m: BillableMinutes, r: ChargeRate): { pence: number; parts: { label: string; minutes: number; percent: number; pence: number }[] } {
  let left = Math.max(0, Math.floor(m.minutes));
  const parts: { label: string; minutes: number; percent: number; pence: number }[] = [];
  for (const [label, want, percent] of [["Bank holiday", m.holiday ?? 0, r.holidayPercent], ["Overtime", m.overtime ?? 0, r.overtimePercent], ["Night", m.night ?? 0, r.nightPercent], ["Weekend", m.weekend ?? 0, r.weekendPercent]] as const) {
    const take = Math.min(left, Math.max(0, Math.floor(want)));
    if (take) { parts.push({ label, minutes: take, percent, pence: pricePart(take, r.hourlyPence, percent) }); left -= take; }
  }
  if (left) parts.unshift({ label: "Standard", minutes: left, percent: 100, pence: pricePart(left, r.hourlyPence, 100) });
  if (m.callout && r.calloutFlatPence) parts.push({ label: "Call-out", minutes: 0, percent: 100, pence: r.calloutFlatPence });
  return { pence: parts.reduce((n, p) => n + p.pence, 0), parts };
}
/** A fixed monthly fee against the hours it covers. */
export function calculateRetainerAndVariance(monthlyRetainerPence: number, contractedMinutes: number, actualMinutes: number) {
  const varianceMinutes = actualMinutes - contractedMinutes, delivered = contractedMinutes ? Math.round((actualMinutes * 1000) / contractedMinutes) / 10 : null;
  return { retainerPence: monthlyRetainerPence, varianceMinutes, deliveredPercent: delivered, state: !contractedMinutes ? "no_contract" as const : varianceMinutes < 0 ? "under" as const : varianceMinutes > 0 ? "over" as const : "on" as const };
}
/** How much of a purchase order is used: a warning from 80%, over once the limit is passed. */
export function poBurnDown(poLimitPence: number | null, invoicedToDatePence: number, draftPence: number) {
  const used = invoicedToDatePence + draftPence;
  if (!poLimitPence) return { usedPence: used, percent: null, leftPence: null, state: "none" as const };
  const percent = Math.floor((used * 100) / poLimitPence);
  return { usedPence: used, percent, leftPence: poLimitPence - used, state: used > poLimitPence ? "over" as const : percent >= 80 ? "warn" as const : "ok" as const };
}
/** A credit for chosen parts of chosen lines: never more than was invoiced on each line. */
export function partialCredit(lines: readonly InvoiceLine[], picks: readonly { index: number; quantity: number }[]): { lines: InvoiceLine[]; errors: string[] } {
  const errors: string[] = [], out: InvoiceLine[] = [];
  for (const p of picks) {
    const l = lines[p.index];
    if (!l) { errors.push(`Line ${p.index + 1} is not on the invoice.`); continue; }
    if (!Number.isInteger(p.quantity) || p.quantity <= 0) { errors.push(`Line ${p.index + 1}: choose how much to credit.`); continue; }
    if (p.quantity > l.quantity) { errors.push(`Line ${p.index + 1}: you cannot credit more than was invoiced.`); continue; }
    out.push({ ...l, text: `Credit: ${l.text}`, quantity: p.quantity, pence: -l.pence });
  }
  if (!picks.length) errors.push("Choose at least one line to credit.");
  return { lines: out, errors };
}

/** Whole calendar months that fall entirely between two days, inclusive: 1 January to 31 March is 3; 15 January to 31 March is 2. */
export function wholeMonths(from: string, to: string): number {
  let y = Number(from.slice(0, 4)), m = Number(from.slice(5, 7)), n = 0;
  if (from.slice(8) !== "01") { m += 1; if (m > 12) { m = 1; y += 1; } }
  for (;;) { const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1, end = addDays(`${ny}-${String(nm).padStart(2, "0")}-01`, -1); if (end > to) return n; n += 1; y = ny; m = nm; }
}
