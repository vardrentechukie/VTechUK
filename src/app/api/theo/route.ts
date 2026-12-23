import { requirePrincipal } from "@/server/principal";
import { askTheo } from "@/server/theo";
import { readJson, route } from "@/server/web";
export const POST = route(async (req) => askTheo(await requirePrincipal(), await readJson(req)), true);
