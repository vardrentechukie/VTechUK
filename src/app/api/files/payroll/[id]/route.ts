import { payrollCsv, type PayrollFormat } from "@/server/payroll";
import { requirePrincipal } from "@/server/principal";
import { csvResponse, route } from "@/server/web";
const formats: PayrollFormat[] = ["totals", "lines", "brightpay", "sage"];
export const GET = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const q = new URL(req.url).searchParams, asked = q.get("format") ?? (q.get("detail") === "1" ? "lines" : "totals");
  const f = await payrollCsv(await requirePrincipal(), (await params).id, formats.includes(asked as PayrollFormat) ? (asked as PayrollFormat) : "totals");
  return csvResponse(f.name, f.csv);
});
