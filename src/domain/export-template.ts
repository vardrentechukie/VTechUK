import { z } from "zod";
import { formatHours, formatPence } from "./payroll-math.ts";

/**
 * Configurable CSV layouts for a pay run. A template says which columns to write, in what order, under which header, and how
 * numbers and dates are written, so one approved run can be given to any payroll provider. Pure functions: no database here.
 */
export type FieldKind = "text" | "hours" | "money" | "date" | "count";
export type FieldDef = { key: string; label: string; kind: FieldKind; scope: "employee" | "element"; sensitive?: boolean };

export const fields: readonly FieldDef[] = [
  { key: "employeeNumber", label: "Employee number", kind: "text", scope: "employee" },
  { key: "employeeName", label: "Full name", kind: "text", scope: "employee" },
  { key: "firstName", label: "First name", kind: "text", scope: "employee" },
  { key: "lastName", label: "Last name", kind: "text", scope: "employee" },
  { key: "email", label: "Email", kind: "text", scope: "employee" },
  { key: "jobTitle", label: "Job title", kind: "text", scope: "employee" },
  { key: "department", label: "Department", kind: "text", scope: "employee" },
  { key: "niNumber", label: "National Insurance number", kind: "text", scope: "employee", sensitive: true },
  { key: "runReference", label: "Pay run reference", kind: "text", scope: "employee" },
  { key: "runName", label: "Pay run name", kind: "text", scope: "employee" },
  { key: "periodStart", label: "Period start", kind: "date", scope: "employee" },
  { key: "periodEnd", label: "Period end", kind: "date", scope: "employee" },
  { key: "payDate", label: "Pay date", kind: "date", scope: "employee" },
  { key: "basicHours", label: "Basic hours", kind: "hours", scope: "employee" },
  { key: "overtimeHours", label: "Overtime hours", kind: "hours", scope: "employee" },
  { key: "totalHours", label: "Total hours", kind: "hours", scope: "employee" },
  { key: "basicPay", label: "Basic pay", kind: "money", scope: "employee" },
  { key: "overtimePay", label: "Overtime pay", kind: "money", scope: "employee" },
  { key: "otherPay", label: "Allowances and other pay", kind: "money", scope: "employee" },
  { key: "grossPay", label: "Gross pay", kind: "money", scope: "employee" },
  { key: "expenses", label: "Expenses repaid", kind: "money", scope: "employee" },
  { key: "deductions", label: "Agreed deductions", kind: "money", scope: "employee" },
  { key: "payBeforeStatutory", label: "Pay before tax and other statutory deductions", kind: "money", scope: "employee" },
  { key: "elementCode", label: "Element code", kind: "text", scope: "element" },
  { key: "elementType", label: "Element type (pay, repaid or deduction)", kind: "text", scope: "element" },
  { key: "elementLabel", label: "Element description", kind: "text", scope: "element" },
  { key: "elementHours", label: "Element hours", kind: "hours", scope: "element" },
  { key: "elementRate", label: "Element hourly rate", kind: "money", scope: "element" },
  { key: "elementAmount", label: "Element amount", kind: "money", scope: "element" },
];
export const fieldByKey = new Map(fields.map((f) => [f.key, f]));

const moneyFormats = ["pounds", "pence"] as const, hourFormats = ["decimal", "minutes", "hhmm"] as const, dateFormats = ["iso", "uk"] as const;
export const columnSchema = z.object({
  header: z.string().trim().min(1).max(60),
  /** A field from the list above, or empty for a column that always holds `literal`. */
  field: z.string().max(40).nullable(),
  literal: z.string().max(80).optional(),
  format: z.string().max(10).optional(),
}).refine((c) => (c.field === null ? c.literal !== undefined : fieldByKey.has(c.field)), { message: "Each column needs a known field or a fixed value." })
  .refine((c) => {
    if (c.format === undefined || c.field === null) return c.format === undefined;
    const kind = fieldByKey.get(c.field)?.kind;
    const allowed: readonly string[] = kind === "money" ? moneyFormats : kind === "hours" ? hourFormats : kind === "date" ? dateFormats : [];
    return allowed.includes(c.format);
  }, { message: "That format is not available for this value." });

export const templateSchema = z.object({
  name: z.string().trim().min(2).max(80),
  /** `employee`: one row per person. `element`: one row for every pay element of every person. */
  rows: z.enum(["employee", "element"]),
  delimiter: z.enum([",", ";", "\t"]).default(","),
  header: z.boolean().default(true),
  quoteAll: z.boolean().default(false),
  lineEnding: z.enum(["crlf", "lf"]).default("crlf"),
  bom: z.boolean().default(false),
  columns: z.array(columnSchema).min(1).max(40),
}).superRefine((t, ctx) => {
  const uses = t.columns.map((c) => (c.field ? fieldByKey.get(c.field) : undefined));
  if (t.rows === "employee" && uses.some((f) => f?.scope === "element")) ctx.addIssue({ code: "custom", message: "Element columns can only be used when each row is one pay element.", path: ["columns"] });
  const seen = new Set<string>();
  for (const c of t.columns) { const h = c.header.toLowerCase(); if (seen.has(h) && t.header) ctx.addIssue({ code: "custom", message: `The header "${c.header}" is used twice.`, path: ["columns"] }); seen.add(h); }
});
export type Template = z.infer<typeof templateSchema>;
export type Column = z.infer<typeof columnSchema>;

export const sensitiveFieldsOf = (t: Pick<Template, "columns">) => t.columns.flatMap((c) => (c.field && fieldByKey.get(c.field)?.sensitive ? [fieldByKey.get(c.field)!.label] : []));

const T = (name: string, rows: Template["rows"], columns: [string, string | null, string?][]): Template => ({ name, rows, delimiter: ",", header: true, quoteAll: false, lineEnding: "crlf", bom: false, columns: columns.map(([header, field, format]) => ({ header, field, ...(format ? { format } : {}) })) });
/** Layouts that ship with Vardren. They are generic: none claims to match a named provider's own import format. */
export const builtInTemplates: { id: string; description: string; template: Template }[] = [
  { id: "builtin:generic-employee", description: "One row per employee: hours and pay totals. A starting point for any provider that imports totals.", template: T("Generic: one row per employee", "employee", [["Employee number", "employeeNumber"], ["First name", "firstName"], ["Last name", "lastName"], ["Basic hours", "basicHours", "decimal"], ["Overtime hours", "overtimeHours", "decimal"], ["Basic pay", "basicPay", "pounds"], ["Overtime pay", "overtimePay", "pounds"], ["Other pay", "otherPay", "pounds"], ["Gross pay", "grossPay", "pounds"], ["Expenses", "expenses", "pounds"], ["Deductions", "deductions", "pounds"]]) },
  { id: "builtin:generic-elements", description: "One row per pay element: lets a provider import each type of pay separately.", template: T("Generic: one row per pay element", "element", [["Employee number", "employeeNumber"], ["First name", "firstName"], ["Last name", "lastName"], ["Pay date", "payDate", "iso"], ["Element code", "elementCode"], ["Element type", "elementType"], ["Description", "elementLabel"], ["Hours", "elementHours", "decimal"], ["Hourly rate", "elementRate", "pounds"], ["Amount", "elementAmount", "pounds"]]) },
];

export type ExportElement = { code: string; kind: "pay" | "reimbursement" | "deduction"; label: string; amountPence: number; minutes?: number; ratePence?: number };
export type ExportLine = {
  employeeNumber: string; employeeName: string; firstName: string; lastName: string; email: string | null; jobTitle: string | null; department: string | null; niNumber: string | null;
  regularMinutes: number; overtimeMinutes: number; grossPence: number; reimbursementPence: number; deductionPence: number; elements: readonly ExportElement[];
};
export type ExportRun = { reference: string; name: string; periodStart: string; periodEnd: string; payDate: string | null };

const hoursText = (minutes: number, format?: string) => (format === "minutes" ? String(minutes) : format === "hhmm" ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}` : formatHours(minutes));
const moneyText = (pence: number, format?: string) => (format === "pence" ? String(pence) : formatPence(pence));
const dateText = (iso: string | null, format?: string) => (!iso ? "" : format === "uk" ? iso.split("-").reverse().join("/") : iso);
const elementType = (kind: ExportElement["kind"]) => (kind === "pay" ? "pay" : kind === "reimbursement" ? "repaid" : "deduction");

type Cell = { kind: FieldKind; value: string | number | null; format?: string };
function value(key: string, run: ExportRun, line: ExportLine, element?: ExportElement): string | number | null {
  const sum = (code: string) => line.elements.filter((e) => e.code === code).reduce((t, e) => t + e.amountPence, 0);
  switch (key) {
    case "employeeNumber": return line.employeeNumber; case "employeeName": return line.employeeName; case "firstName": return line.firstName; case "lastName": return line.lastName;
    case "email": return line.email; case "jobTitle": return line.jobTitle; case "department": return line.department; case "niNumber": return line.niNumber;
    case "runReference": return run.reference; case "runName": return run.name; case "periodStart": return run.periodStart; case "periodEnd": return run.periodEnd; case "payDate": return run.payDate;
    case "basicHours": return line.regularMinutes; case "overtimeHours": return line.overtimeMinutes; case "totalHours": return line.regularMinutes + line.overtimeMinutes;
    case "basicPay": return sum("regular"); case "overtimePay": return sum("overtime"); case "otherPay": return line.grossPence - sum("regular") - sum("overtime");
    case "grossPay": return line.grossPence; case "expenses": return line.reimbursementPence; case "deductions": return line.deductionPence;
    case "payBeforeStatutory": return line.grossPence + line.reimbursementPence - line.deductionPence;
    case "elementCode": return element?.code ?? null; case "elementType": return element ? elementType(element.kind) : null; case "elementLabel": return element?.label ?? null;
    case "elementHours": return element?.minutes ?? 0; case "elementRate": return element?.ratePence ?? 0; case "elementAmount": return element?.amountPence ?? 0;
    default: throw new Error(`Unknown export field ${key}`);
  }
}
const render = (cell: Cell) => {
  if (cell.value === null || cell.value === undefined) return "";
  if (cell.kind === "hours") return hoursText(Number(cell.value), cell.format);
  if (cell.kind === "money") return moneyText(Number(cell.value), cell.format);
  if (cell.kind === "date") return dateText(String(cell.value), cell.format);
  return String(cell.value);
};
/** Text a person typed could start with = + - @ and be run as a formula by a spreadsheet, so those cells are made safe. Figures are never altered. */
const safeText = (text: string) => (/^[\u0000-\u0020]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text) ? `'${text}` : text);

export function renderExport(template: Template, run: ExportRun, lines: readonly ExportLine[]): { csv: string; rows: number } {
  const quote = (text: string, force: boolean) => (force || text.includes(template.delimiter) || /["\r\n]/.test(text) || /^\s|\s$/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);
  const eol = template.lineEnding === "lf" ? "\n" : "\r\n";
  const out: string[] = [];
  if (template.header) out.push(template.columns.map((c) => quote(safeText(c.header), template.quoteAll)).join(template.delimiter));
  const row = (line: ExportLine, element?: ExportElement) => template.columns.map((c) => {
    if (c.field === null) return quote(safeText(c.literal ?? ""), template.quoteAll);
    const def = fieldByKey.get(c.field)!;
    const text = render({ kind: def.kind, value: value(c.field, run, line, element), format: c.format });
    return quote(def.kind === "text" ? safeText(text) : text, template.quoteAll);
  }).join(template.delimiter);
  let rows = 0;
  for (const line of lines) {
    if (template.rows === "employee") { out.push(row(line)); rows += 1; }
    else for (const element of line.elements) { out.push(row(line, element)); rows += 1; }
  }
  return { csv: (template.bom ? "\ufeff" : "") + out.join(eol) + (out.length ? eol : ""), rows };
}
