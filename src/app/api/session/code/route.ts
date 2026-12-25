import { z } from "zod";
import { limit, parse } from "@/server/action";
import { withCode } from "@/server/identity";
import { answer, callerAddress, limitPool, readJson, route } from "@/server/web";
/** The second step: a code from the authenticator app, or a recovery code. */
export const POST = route(async (req) => {
  await limit(`session:${callerAddress(req)}`, 60, 300, limitPool());
  const { token, code } = parse(z.object({ token: z.string().max(120), code: z.string().trim().min(1, "Enter the code").max(40) }), await readJson(req));
  return answer(await withCode(token, code));
}, true);
