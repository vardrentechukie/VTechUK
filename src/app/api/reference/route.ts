import { parse } from "@/server/action";
import { HttpError } from "@/server/errors";
import { answerReference, referenceAnswer } from "@/server/recruit";
import { callerAddress, readJson, route } from "@/server/web";
/** A referee's answer, through the link they were emailed. */
export const POST = route(async (req) => {
  const i = parse(referenceAnswer, await readJson(req));
  if (!(await answerReference(i, callerAddress(req)))) throw new HttpError(410, "This link has already been used or has expired.");
  return { ok: true };
}, true);
