import { acknowledgementsCsv } from "@/server/data-protection";
import { requirePrincipal } from "@/server/principal";
import { route } from "@/server/web";
/** Every acknowledgement of the data protection notice, for administrators. The export itself is audited. */
export const GET = route(async () => {
  const csv = await acknowledgementsCsv(await requirePrincipal());
  return new Response(`\uFEFF${csv}`, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="notice-acknowledgements-${new Date().toISOString().slice(0, 10)}.csv"`, "cache-control": "no-store" } });
});
