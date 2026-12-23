import { openEvidence, verifyEvidence } from "@/server/evidence";
import { requirePrincipal } from "@/server/principal";
import { route } from "@/server/web";
type C = { params: Promise<{ id: string }> };
export const GET = route<C>(async (_req, { params }) => openEvidence(await requirePrincipal(), (await params).id));
/** Checks the stored file against its original fingerprint. */
export const POST = route<C>(async (_req, { params }) => verifyEvidence(await requirePrincipal(), (await params).id), true);
