import { inTenant, parse } from "@/server/action";
import { HttpError } from "@/server/errors";
import { accountActions } from "@/server/passwords";
import { requirePrincipal } from "@/server/principal";
import { actions } from "@/server/registry";
import { readJson, route } from "@/server/web";

export const POST = route<{ params: Promise<{ action: string }> }>(async (req, { params }) => {
  const { action: name } = await params;
  // Changes to your own sign-in do slow work and open their own transactions, so none is held open around them.
  if (Object.hasOwn(accountActions, name)) { const a = accountActions[name], me = await requirePrincipal(); return ((await a.run(me, parse(a.schema, await readJson(req)))) as object | undefined) ?? { ok: true }; }
  const chosen = Object.hasOwn(actions, name) ? actions[name] : null;
  if (!chosen) throw new HttpError(404, "There is no such action");
  const p = await requirePrincipal();
  const input = parse(chosen.schema, await readJson(req, name.startsWith("roster.") ? 1_500_000 : name.startsWith("people.") || name === "licence.check" ? 500_000 : undefined));
  return ((await inTenant(p, (ctx) => chosen.run(ctx, input as never))) as object | undefined) ?? { ok: true };
}, true);
