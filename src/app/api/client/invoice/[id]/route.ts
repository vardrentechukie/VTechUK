import { clientFile } from "@/server/clients";
import { HttpError } from "@/server/errors";
import { pdfResponse, route } from "@/server/web";
export const GET = route<{ params: Promise<{ id: string }> }>(async (_, { params }) => { const f = await clientFile((await params).id); if (!f) throw new HttpError(401, "Sign in again to download this"); return pdfResponse(f.name, f.bytes); });
