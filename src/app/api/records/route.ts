import { errorResponse } from "@/server/errors";
import { assertSameOrigin, jsonBody, requirePrincipal } from "@/server/request";
import { createRecord, listRecords } from "@/server/records";
import type { RecordType } from "@/domain/record-input";
import { recordTypes } from "@/domain/record-input";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const p = await requirePrincipal(req);
    const url = new URL(req.url);
    const type = url.searchParams.get("type");
    const filter = {
      type: type && (recordTypes as readonly string[]).includes(type) ? (type as RecordType) : undefined,
      onlyOpen: url.searchParams.get("open") === "1",
    };
    return Response.json({ records: await listRecords(p, filter) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const p = await requirePrincipal(req);
    const created = await createRecord(p, await jsonBody(req));
    return Response.json(created, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
