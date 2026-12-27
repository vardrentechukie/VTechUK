import "server-only";
import { classifyHost } from "@/domain/tenant-host";
import { domainForHost, tenantRecord } from "./tenant-domain-repository";

/**
 * Decides which workspace a request belongs to, from the verified Host header only.
 * Never from a query string, a body, a cookie, local storage or an organisation ID sent by the browser.
 * Never falls back to another company: an unknown host is an unknown host.
 */
export type TenantRoute =
  | { kind: "platform" }
  | { kind: "www" }
  | { kind: "tenant"; organisationId: string; slug: string; hostname: string; primaryHostname: string | null; custom: boolean; redirectTo: string | null }
  | { kind: "unknown"; reason: "invalid" | "reserved" | "not_found" | "not_active" };

export const platformRoot = () => process.env.PLATFORM_ROOT_DOMAIN ?? "vardren.co.uk";

export async function resolveTenantFromHost(rawHost: string | null, root: string = platformRoot()): Promise<TenantRoute> {
  const c = classifyHost(rawHost, root);
  if (c.kind === "platform") return { kind: "platform" };
  if (c.kind === "www") return { kind: "www" };
  if (c.kind === "invalid") return { kind: "unknown", reason: "invalid" };
  if (c.kind === "reserved") return { kind: "unknown", reason: "reserved" };
  const hostname = c.hostname;
  const domain = await domainForHost(hostname);
  if (!domain) return { kind: "unknown", reason: "not_found" };
  // A platform name must be a platform subdomain, and a customer domain must be a customer domain: no crossing over.
  if (domain.status !== "active") return { kind: "unknown", reason: "not_active" };
  if ((domain.domainType === "platform_subdomain") !== (c.kind === "platform_subdomain")) return { kind: "unknown", reason: "not_found" };
  const tenant = await tenantRecord(domain.organisationId);
  if (!tenant || tenant.status !== "active") return { kind: "unknown", reason: "not_active" };
  const redirectTo = !domain.isPrimary && domain.redirectToPrimary && tenant.primaryHostname ? tenant.primaryHostname : null;
  return { kind: "tenant", organisationId: domain.organisationId, slug: tenant.slug, hostname, primaryHostname: tenant.primaryHostname, custom: domain.domainType === "customer_custom_domain", redirectTo };
}
