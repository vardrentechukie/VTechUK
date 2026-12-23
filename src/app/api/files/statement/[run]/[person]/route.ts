import { statementPdf } from "@/server/payroll";
import { requirePrincipal } from "@/server/principal";
import { route } from "@/server/web";
export const GET = route<{ params: Promise<{ run: string; person: string }> }>(async (_req, { params }) => {
  const p = await requirePrincipal();
  const { run, person } = await params;
  return new Response(Buffer.from(await statementPdf(p, run, person === "me" ? p.id : person)), { headers: { "content-type": "application/pdf", "content-disposition": 'inline; filename="pay-statement.pdf"', "cache-control": "private, no-store" } });
});
