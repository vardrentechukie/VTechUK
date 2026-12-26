import { incidentPdf } from "@/server/incident-pdf";
import { requirePrincipal } from "@/server/principal";
import { route } from "@/server/web";
export const GET = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => incidentPdf(await requirePrincipal(), (await params).id, new URL(req.url).searchParams.get("for") === "police"));
