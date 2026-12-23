import { payrollCsv } from "@/server/payroll";
import { requirePrincipal } from "@/server/principal";
import { csvResponse, route } from "@/server/web";
export const GET = route<{ params: Promise<{ id: string }> }>(async (_req, { params }) => { const f = await payrollCsv(await requirePrincipal(), (await params).id); return csvResponse(f.name, f.csv); });
