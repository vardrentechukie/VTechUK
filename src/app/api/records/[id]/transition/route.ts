import { errorResponse } from "@/server/errors";
import { assertSameOrigin, jsonBody, requirePrincipal } from "@/server/request";
import { transitionRecord } from "@/server/records";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(req);
    const p = await requirePrincipal(req);
    const { id } = await params;
    await transitionRecord(p, id, await jsonBody(req));
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
