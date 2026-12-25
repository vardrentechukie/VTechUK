import { parse } from "@/server/action";
import { askForAccount, signupInput } from "@/server/signup";
import { callerAddress, readJson, route } from "@/server/web";
export const POST = route(async (req) => { await askForAccount(parse(signupInput, await readJson(req, 10_000)), callerAddress(req)); }, true);
