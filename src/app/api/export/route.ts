import { z } from "zod";
import { parse } from "@/server/action";
import { requirePrincipal } from "@/server/principal";
import { exportCsv } from "@/server/reports";
import { csvResponse, route } from "@/server/web";
export const GET = route(async (req) => {
  const q = parse(z.object({ what: z.string(), from: z.iso.date(), to: z.iso.date() }), Object.fromEntries(new URL(req.url).searchParams));
  return csvResponse(`vardren-${q.what}-${q.from}-to-${q.to}.csv`, await exportCsv(await requirePrincipal(), q.what, q.from, q.to));
});
