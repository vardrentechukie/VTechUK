import { openDocument } from "@/server/evidence";
import { requirePrincipal } from "@/server/principal";
import { route } from "@/server/web";
export const GET = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => openDocument(await requirePrincipal(), (await params).id, Number(new URL(req.url).searchParams.get("version")) || undefined));
