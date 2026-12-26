import { cookies } from "next/headers";
import { HttpError } from "@/server/errors";
import { platformAdminFromCookie, sessionCookie } from "@/server/principal";
import { billFile } from "@/server/vardren";
import { pdfResponse, route } from "@/server/web";
export const GET = route<{ params: Promise<{ id: string }> }>(async (_, { params }) => { if (!(await platformAdminFromCookie((await cookies()).get(sessionCookie)?.value))) throw new HttpError(404, "Not found"); const f = await billFile((await params).id); return pdfResponse(f.name, f.bytes); });
