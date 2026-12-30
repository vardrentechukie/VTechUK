import { z } from "zod";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { limit, parse } from "@/server/action";
import { passkeySignInOptions, withPasskey } from "@/server/identity";
import { passkeyPlace } from "@/server/passkey-place";
import { organisationForRequest } from "@/server/tenant/current-tenant";
import { answer, callerAddress, deviceOf, limitPool, readJson, route } from "@/server/web";

const org = z.string().trim().max(60).nullable().default(null);
/** Signing in with a passkey: first a challenge, then the device's signed answer. On a company address the company comes from the address. */
export const POST = route(async (req) => {
  await limit(`session:${callerAddress(req)}`, 60, 300, limitPool());
  const input = parse(z.union([z.object({ stage: z.literal("options"), org }), z.object({ stage: z.literal("verify"), org, response: z.object({ id: z.string().max(1400), rawId: z.string().max(1400), type: z.literal("public-key"), response: z.object({ clientDataJSON: z.string().max(4000), authenticatorData: z.string().max(4000), signature: z.string().max(2000), userHandle: z.string().max(400).optional() }).passthrough() }).passthrough() })]), await readJson(req));
  const organisation = await organisationForRequest(input.org), place = await passkeyPlace();
  if (input.stage === "options") return passkeySignInOptions(organisation, place);
  return answer(await withPasskey(organisation, place, input.response as unknown as AuthenticationResponseJSON, deviceOf(req)));
}, true);
