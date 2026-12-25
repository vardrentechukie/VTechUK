import { invoiceFile } from "@/server/invoices";
import { requirePrincipal } from "@/server/principal";
import { pdfResponse, route } from "@/server/web";
export const GET = route<{ params: Promise<{ id: string }> }>(async (_, { params }) => { const f = await invoiceFile(await requirePrincipal(), (await params).id); return pdfResponse(f.name, f.bytes); });
