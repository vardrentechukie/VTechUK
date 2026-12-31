import { clientSend } from "@/server/chat-client";
import { HttpError } from "@/server/errors";
import { readJson, route } from "@/server/web";
/** A client user writes in a conversation opened with them. */
export const POST = route(async (req) => {
  const r = await clientSend(await readJson(req));
  if (!r) throw new HttpError(401, "Sign in again");
  return r;
}, true);
