import { parse } from "@/server/action";
import { sendClientCode, signInInput } from "@/server/clients";
import { callerAddress, readJson, route } from "@/server/web";
export const POST = route(async (req) => { const i = parse(signInInput, await readJson(req)); await sendClientCode(i.org, i.email, callerAddress(req)); }, true);
