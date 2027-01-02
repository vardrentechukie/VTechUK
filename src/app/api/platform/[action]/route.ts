import { cookies } from "next/headers";
import { parse } from "@/server/action";
import { platformActions as core } from "@/server/admin";
import { platformDpActions } from "@/server/data-protection";
const platformActions = { ...core, ...platformDpActions };
import { HttpError } from "@/server/errors";
import { platformAdminFromCookie, sessionCookie } from "@/server/principal";
import { readJson, route } from "@/server/web";

export const POST = route<{ params: Promise<{ action: string }> }>(async (req, { params }) => {
  const { action: name } = await params;
  const admin = await platformAdminFromCookie((await cookies()).get(sessionCookie)?.value);
  if (!admin || !Object.hasOwn(platformActions, name)) throw new HttpError(404, "There is no such action");
  const chosen = platformActions[name as keyof typeof platformActions];
  return ((await chosen.run(admin, parse(chosen.schema, await readJson(req)) as never)) as object | undefined) ?? { ok: true };
}, true);
