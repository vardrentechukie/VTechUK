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
export type XeroRow = { number: string; client: string; email: string; po: string; issued: string; due: string; vat: VatChoice; lines: InvoiceLine[] };
/** Xero's own sales invoice template, column for column. */
export const xeroCsv = (list: readonly XeroRow[], account: string) => toCsv(["*ContactName", "EmailAddress", "*InvoiceNumber", "Reference", "*InvoiceDate", "*DueDate", "*Description", "*Quantity", "*UnitAmount", "*AccountCode", "*TaxType", "Currency"],
  list.flatMap((i) => i.lines.map((l) => [i.client, i.email, i.number, i.po, uk(i.issued), uk(i.due), l.text, l.quantity / 100, (l.pence / 100).toFixed(2), account, taxes[i.vat], "GBP"])));
