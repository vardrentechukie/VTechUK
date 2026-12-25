import "server-only";
import { dateText, whenText } from "@/domain/time";
import type { SecurityView } from "@/components/security";
import { mySecurity, type Me } from "./identity";
export async function securityView(me: Me): Promise<SecurityView> {
  const s = await mySecurity(me), on = (d: Date | null) => (d ? dateText(d.toISOString().slice(0, 10)) : "");
  return { hasPassword: s.hasPassword, passwordAt: on(s.passwordAt), temporary: s.temporary, appSince: on(s.appSince), codes: s.codes, google: s.google, mayTurnOff: s.mayTurnOff, sessions: s.sessions.map((x) => ({ id: x.id, device: x.device, method: x.method, when: `Last used ${whenText(x.seen_at)}. Signed in ${whenText(x.auth_at)}${x.method === "google" ? " with Google" : ""}.`, here: x.id === s.here })) };
}
