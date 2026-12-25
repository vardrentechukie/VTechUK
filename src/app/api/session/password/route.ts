import { z } from "zod";
import { limit, parse } from "@/server/action";
import { chooseByLink } from "@/server/identity";
import { callerAddress, limitPool, readJson, route } from "@/server/web";
export const POST = route(async (req) => {
  await limit(`session:${callerAddress(req)}`, 60, 300, limitPool());
  const { token, password } = parse(z.object({ token: z.string().max(120), password: z.string().max(1000) }), await readJson(req));
  return chooseByLink(token, password);
}, true);
