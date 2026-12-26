import { z } from "zod";
import { parse } from "@/server/action";
import { openClient, signInInput } from "@/server/clients";
import { callerAddress, readJson, route } from "@/server/web";
export const POST = route(async (req) => { const i = parse(signInInput.extend({ code: z.string().trim().regex(/^\d{8}$/, "Enter the eight digits") }), await readJson(req)); await openClient(i.org, i.email, i.code, callerAddress(req)); }, true);
