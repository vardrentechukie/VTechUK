import { portalAct } from "@/server/candidate";
import { callerAddress, readJson, route } from "@/server/web";
/** Changes from the page a person being vetted fills in. The link in the body is the only key. */
export const POST = route(async (req) => portalAct(await readJson(req), callerAddress(req)), true);
