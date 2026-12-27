import { z } from "zod";
import { limit, parse } from "@/server/action";
import { forgotten } from "@/server/identity";
import { organisationForRequest } from "@/server/tenant/current-tenant";
import { sendOutbox } from "@/server/outbox";
import { callerAddress, limitPool, readJson, route } from "@/server/web";
/** Asks for a link to choose a password. The answer never says whether the account exists. */
export const POST = route(async (req) => {
  const { org: sent, email } = parse(z.object({ org: z.string().trim().max(60).nullable(), email: z.string().trim().toLowerCase().max(254) }), await readJson(req));
  const org = await organisationForRequest(sent);
  await limit(`reset:${callerAddress(req)}`, 20, 900, limitPool());
  await limit(`reset:${(org ?? "platform").toLowerCase()}:${email}`, 4, 3600, limitPool());
  const done = await forgotten(org, email);
  // Sent now if possible. If not, the every-minute job does it. Not waited for, because the wait would give the account away.
  if (done.org) void sendOutbox(done.org).catch((error) => console.error("password links will be sent by the next job", error));
}, true);
