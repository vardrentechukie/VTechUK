import { timingSafeEqual } from "node:crypto";
import { HttpError } from "@/server/errors";
import { jobs, runJob } from "@/server/jobs";
import { route } from "@/server/web";

/** Called by Cloud Scheduler with a shared secret from Secret Manager. A failed run answers 500 so it is retried and shows in monitoring. */
export const POST = route<{ params: Promise<{ job: string }> }>(async (req, { params }) => {
  const expected = Buffer.from(process.env.CRON_SECRET ?? "");
  const given = Buffer.from(req.headers.get("x-job-secret") ?? "");
  if (expected.length < 32 || given.length !== expected.length || !timingSafeEqual(given, expected)) throw new HttpError(401, "Not allowed");
  const { job } = await params;
  if (!Object.hasOwn(jobs, job)) throw new HttpError(404, "There is no such job");
  const result = await runJob(job);
  return Response.json(result, { status: result.ok ? 200 : 500 });
});
