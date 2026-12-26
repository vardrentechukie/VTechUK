import { requirePrincipal } from "@/server/principal";
import { myBillFile } from "@/server/vardren";
import { pdfResponse, route } from "@/server/web";
export const GET = route<{ params: Promise<{ id: string }> }>(async (_, { params }) => { const f = await myBillFile(await requirePrincipal(), (await params).id); return pdfResponse(f.name, f.bytes); });
