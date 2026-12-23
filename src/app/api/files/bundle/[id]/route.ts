import { evidenceBundle } from "@/server/packs";
import { requirePrincipal } from "@/server/principal";
import { route } from "@/server/web";
export const GET = route<{ params: Promise<{ id: string }> }>(async (_req, { params }) => evidenceBundle(await requirePrincipal(), (await params).id));
