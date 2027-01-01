import { clientReportIssue } from "@/server/client-fm";
import { HttpError } from "@/server/errors";
import { readJson, route } from "@/server/web";
/** A client user reports a fault at one of their sites. */
export const POST = route(async (req) => {
  const r = await clientReportIssue(await readJson(req));
  if (!r) throw new HttpError(401, "Sign in again");
  return r;
}, true);
