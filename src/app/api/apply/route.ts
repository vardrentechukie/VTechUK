import { parse } from "@/server/action";
import { applicationInput, submitApplication } from "@/server/recruit";
import { organisationForRequest } from "@/server/tenant/current-tenant";
import { callerAddress, readJson, route } from "@/server/web";
/** A public job application. The company comes from the address, or from the code on a shared address. */
export const POST = route(async (req) => {
  const i = parse(applicationInput, await readJson(req));
  await submitApplication(await organisationForRequest(i.org), i, callerAddress(req));
  return { ok: true };
}, true);
