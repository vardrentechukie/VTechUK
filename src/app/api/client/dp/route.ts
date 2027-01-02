import { clientAcknowledge } from "@/server/data-protection";
import { HttpError } from "@/server/errors";
import { readJson, route } from "@/server/web";
/** A client user acknowledges the data protection notice. */
export const POST = route(async (req) => {
  const r = await clientAcknowledge(await readJson(req));
  if (!r) throw new HttpError(401, "Sign in again");
  return r;
}, true);
