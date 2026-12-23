import { z } from "zod";
import { parse } from "@/server/action";
import { assessorPack } from "@/server/packs";
import { requirePrincipal } from "@/server/principal";
import { route } from "@/server/web";
export const GET = route(async (req) => { const q = parse(z.object({ from: z.iso.date(), to: z.iso.date() }), Object.fromEntries(new URL(req.url).searchParams)); return assessorPack(await requirePrincipal(), q.from, q.to); });
