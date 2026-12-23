import { payrollCsv } from "@/server/payroll";
import { requirePrincipal } from "@/server/principal";
import { csvResponse, route } from "@/server/web";
export const GET = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => { const f = await payrollCsv(await requirePrincipal(), (await params).id, new URL(req.url).searchParams.get("detail") === "1"); return csvResponse(f.name, f.csv); });
