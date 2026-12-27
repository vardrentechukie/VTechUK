import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { TENANT_HOST_HEADER } from "@/domain/tenant-host";
import { HttpError } from "../errors";
import { resolveTenantFromHost, type TenantRoute } from "./resolve-tenant";

type HostTenant = Extract<TenantRoute, { kind: "tenant" | "unknown" }>;

/** The workspace this request's address belongs to, or null when the address is not a company address. One lookup per request. */
export const hostTenant = cache(async (): Promise<HostTenant | null> => {
  const host = (await headers()).get(TENANT_HOST_HEADER);
  if (!host) return null;
  const r = await resolveTenantFromHost(host);
  return r.kind === "tenant" || r.kind === "unknown" ? r : { kind: "unknown", reason: "not_found" };
});

/**
 * The organisation code a sign-in, Google sign-in or reset request is for.
 * On a company address it is always that company's, whatever the browser sent; platform sign-in is never possible there.
 */
export async function organisationForRequest(sent: string | null): Promise<string | null> {
  const t = await hostTenant();
  if (!t) return sent;
  if (t.kind !== "tenant") throw new HttpError(404, "There is no workspace at this address. Check the link you were sent.");
  return t.slug;
}

/** True when the signed-in organisation is not the one this address belongs to. Such a session is treated as signed out here. */
export async function wrongWorkspace(organisationId: string): Promise<boolean> {
  const t = await hostTenant();
  return !!t && (t.kind !== "tenant" || t.organisationId !== organisationId);
}
