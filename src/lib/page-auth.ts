import "server-only";
import { cookies } from "next/headers";
import { principalFromSession, sessionCookie, type Principal } from "@/server/principal";

/** The signed-in person for a server-rendered page, or null. Pages redirect to /login when null. */
export async function currentPrincipal(): Promise<Principal | null> {
  const jar = await cookies();
  return principalFromSession(jar.get(sessionCookie)?.value);
}
