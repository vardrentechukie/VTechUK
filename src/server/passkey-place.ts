import "server-only";
import { headers } from "next/headers";
import { TENANT_HOST_HEADER } from "@/domain/tenant-host";
import { HttpError } from "./errors";
import type { Place } from "./identity";
import { hostTenant } from "./tenant/current-tenant";

/**
 * The address a passkey belongs to. On a company address it is that address, which the proxy has already checked; otherwise the service's own
 * public address. The browser's origin must match it exactly, or the passkey library refuses the answer. Local development may use localhost.
 */
export async function passkeyPlace(): Promise<Place> {
  const h = await headers(), t = await hostTenant();
  if (t) {
    if (t.kind !== "tenant") throw new HttpError(404, "There is no workspace at this address.");
    const host = h.get(TENANT_HOST_HEADER)!, sent = h.get("origin");
    // Local development serves company addresses such as harbour.localhost over plain http, on a port.
    if (process.env.NODE_ENV !== "production" && sent && new URL(sent).hostname === host && host.endsWith(".localhost")) return { rpID: host, origin: new URL(sent).origin };
    return { rpID: host, origin: `https://${host}` };
  }
  const sent = h.get("origin");
  if (process.env.NODE_ENV !== "production" && sent) { const u = new URL(sent); if (u.hostname === "localhost" || u.hostname === "127.0.0.1") return { rpID: u.hostname, origin: u.origin }; }
  if (process.env.PUBLIC_URL) { const u = new URL(process.env.PUBLIC_URL); return { rpID: u.hostname, origin: u.origin }; }
  throw new HttpError(400, "Passkeys are not available at this address.");
}

/** This company's own address, for the company switcher. Null away from a company address. */
export async function companyAddress(): Promise<string | null> {
  const t = await hostTenant();
  if (t?.kind !== "tenant") return null;
  const h = await headers(), host = h.get(TENANT_HOST_HEADER)!;
  if (process.env.NODE_ENV !== "production" && host.endsWith(".localhost")) return `http://${h.get("host") ?? host}`;
  return `https://${host}`;
}

/** The shared Vardren domain when this company address is under it, so the company switcher can share its list across companies. */
export async function sharedRoot(): Promise<string | null> {
  const t = await hostTenant(), root = (process.env.PLATFORM_ROOT_DOMAIN ?? "vardren.co.uk").toLowerCase();
  if (t?.kind !== "tenant") return null;
  const host = (await headers()).get(TENANT_HOST_HEADER)!;
  return host.endsWith(`.${root}`) ? root : null;
}
