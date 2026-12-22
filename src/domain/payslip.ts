import { z } from "zod";
import { AmountError } from "./payroll-math.ts";
import { poundsToPence } from "./pay-calc.ts";

/**
 * Payslip figures. Vardren supplies gross pay and the pay elements. Tax, National Insurance, pension, student loan, net pay and
 * year-to-date figures are calculated by the payroll provider and imported. Nothing here calculates them.
 */
export const deductionKinds = [
  { key: "tax", label: "Income tax (PAYE)" },
  { key: "ni", label: "National Insurance" },
  { key: "pension", label: "Employee pension" },
  { key: "studentLoan", label: "Student loan" },
  { key: "other", label: "Other deduction" },
] as const;
export type DeductionKind = (typeof deductionKinds)[number]["key"];
export type ProviderDeduction = { kind: DeductionKind; label: string; amountPence: number };
export type YearToDate = { providerGrossPence?: number; providerTaxPence?: number; providerNiPence?: number; providerPensionPence?: number; vardrenGrossPence?: number };

/** The UK tax year (6 April to 5 April) a date falls in, for example 2026-27. */
export function taxYearOf(date: string): { label: string; start: string; end: string } {
  const [y, m, d] = date.split("-").map(Number);
  const start = m > 4 || (m === 4 && d >= 6) ? y : y - 1;
  return { label: `${start}-${String((start + 1) % 100).padStart(2, "0")}`, start: `${start}-04-06`, end: `${start + 1}-04-05` };
}

const amount = (label: string) => z.string().trim().max(20).optional().transform((value, ctx) => {
  if (value === undefined || value === "") return undefined;
  const cleaned = value.replace(/^£/, "").replaceAll(",", "");
  if (cleaned.startsWith("-")) { ctx.addIssue({ code: "custom", message: `${label} is negative. Refunds and negative amounts are not supported; enter them as an adjustment in the next pay run.` }); return z.NEVER; }
  try { return poundsToPence(cleaned, label); } catch (error) { ctx.addIssue({ code: "custom", message: error instanceof AmountError ? error.message : `${label} is not a valid amount.` }); return z.NEVER; }
});
export const importRowSchema = z.object({
  employeeNumber: z.string().trim().min(1).max(40),
  taxCode: z.string().trim().max(20).optional(),
  tax: amount("Income tax"), ni: amount("National Insurance"), pension: amount("Employee pension"), studentLoan: amount("Student loan"), other: amount("Other deduction"),
  otherLabel: z.string().trim().max(60).optional(),
  net: amount("Net pay"),
  ytdGross: amount("Year-to-date gross"), ytdTax: amount("Year-to-date tax"), ytdNi: amount("Year-to-date National Insurance"), ytdPension: amount("Year-to-date pension"),
  providerReference: z.string().trim().max(80).optional(),
});
export type ImportRow = z.infer<typeof importRowSchema>;
export const importFields: { key: keyof ImportRow; label: string; required?: boolean }[] = [
  { key: "employeeNumber", label: "Employee number", required: true }, { key: "taxCode", label: "Tax code" }, { key: "tax", label: "Income tax (PAYE)" }, { key: "ni", label: "National Insurance" },
  { key: "pension", label: "Employee pension" }, { key: "studentLoan", label: "Student loan" }, { key: "other", label: "Other deductions (total)" }, { key: "otherLabel", label: "Other deduction description" },
  { key: "net", label: "Net pay" }, { key: "ytdGross", label: "Year-to-date gross" }, { key: "ytdTax", label: "Year-to-date tax" }, { key: "ytdNi", label: "Year-to-date National Insurance" }, { key: "ytdPension", label: "Year-to-date pension" }, { key: "providerReference", label: "Provider reference" },
];

export function deductionsOf(row: ImportRow): ProviderDeduction[] {
  const out: ProviderDeduction[] = [];
  for (const [kind, value] of [["tax", row.tax], ["ni", row.ni], ["pension", row.pension], ["studentLoan", row.studentLoan], ["other", row.other]] as const) {
    if (value) out.push({ kind, label: kind === "other" ? row.otherLabel || "Other deduction" : deductionKinds.find((k) => k.key === kind)!.label, amountPence: value });
  }
  return out;
}

/** Net pay must be what is left of pay before statutory deductions after the provider's deductions. When the provider gave a net figure that disagrees, the row is refused. */
export function reconcile(payBeforeStatutoryPence: number, deductions: readonly ProviderDeduction[], providerNetPence: number | undefined) {
  const taken = deductions.reduce((total, d) => total + d.amountPence, 0);
  const expected = payBeforeStatutoryPence - taken;
  if (expected < 0) return { ok: false as const, takenPence: taken, message: "The deductions are more than the pay before statutory deductions." };
  if (providerNetPence !== undefined && providerNetPence !== expected) return { ok: false as const, takenPence: taken, message: `The net pay does not match: pay before statutory deductions less these deductions is ${(expected / 100).toFixed(2)}, but the file says ${(providerNetPence / 100).toFixed(2)}.` };
  return { ok: true as const, takenPence: taken, netPence: expected, source: providerNetPence === undefined ? ("calculated" as const) : ("provider" as const) };
}

export type PayslipElement = { id?: string; code: string; kind: "pay" | "reimbursement" | "deduction"; label: string; amountPence: number; minutes?: number; ratePence?: number; multiplierPercent?: number };
/** Everything a payslip shows, as stored when it was created and completed by the provider import. */
export type PayslipView = {
  id: string; status: "draft" | "published"; reference: string;
  employerName: string; employerAddress: string | null; payeReference: string | null; accountsOfficeReference: string | null;
  employeeName: string; employeeNumber: string; niNumber: string | null; taxCode: string | null;
  periodStart: string; periodEnd: string; payDate: string | null; taxYear: string; runReference: string;
  elements: PayslipElement[]; grossPence: number; reimbursementPence: number; agreedDeductionPence: number;
  providerDeductions: ProviderDeduction[]; providerDeductionPence: number; netPence: number | null; netSource: "provider" | "calculated" | null;
  yearToDate: YearToDate; providerReference: string | null; publishedAt: string | null;
};
export const payslipReference = (runReference: string, employeeNumber: string) => `${runReference}/${employeeNumber}`;
