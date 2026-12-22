import { timingSafeEqual } from "node:crypto";
import { HttpError, errorResponse } from "@/server/errors";
import { sweepOverdueLoneWorkers } from "@/server/records";

export const dynamic = "force-dynamic";

/**
 * Called by Cloud Scheduler every five minutes. Authenticated with a shared secret held in Secret Manager.
 * The header is compared in constant time.
 */
export async function POST(req: Request) {
  try {
    const expected = process.env.CRON_SECRET ?? "";
    const given = req.headers.get("x-job-secret") ?? "";
    if (expected.length < 32 || given.length !== expected.length || !timingSafeEqual(Buffer.from(given), Buffer.from(expected))) {
      throw new HttpError(401, "Not allowed");
    }
    const overdue = await sweepOverdueLoneWorkers();
    return Response.json({ overdue });
  } catch (error) {
    return errorResponse(error);
  }
}
