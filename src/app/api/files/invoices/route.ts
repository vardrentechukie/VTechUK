import { z } from "zod";
import { parse } from "@/server/action";
import { xeroFile } from "@/server/invoices";
import { requirePrincipal } from "@/server/principal";
import { csvResponse, route } from "@/server/web";
export const GET = route(async (req) => { const q = parse(z.object({ from: z.iso.date(), to: z.iso.date() }), Object.fromEntries(new URL(req.url).searchParams)); return csvResponse(`xero-invoices-${q.from}-to-${q.to}.csv`, await xeroFile(await requirePrincipal(), q.from, q.to)); });
