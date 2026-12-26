import { cookies } from "next/headers";
import { z } from "zod";
import { parse } from "@/server/action";
import { enterShareCode, shareCookie } from "@/server/evidence";
import { callerAddress, readJson, route } from "@/server/web";
export const POST = route<{ params: Promise<{ token: string }> }>(async (req, { params }) => {
  const { code } = parse(z.object({ code: z.string().trim().regex(/^\d{8}$/, "Enter the eight digits") }), await readJson(req));
  (await cookies()).set(shareCookie, await enterShareCode((await params).token, callerAddress(req), code), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 7200 });
}, true);
