import "server-only";
import { appPool, withTenant } from "../db";

/**
 * The only place that reads tenant_domains for routing. Two steps, on purpose:
 * 1. Before the company is known, the app may read the single row for the exact normalised host (policy by_host).
 * 2. The company's own organisation and primary address are then read inside that company's tenant context.
 * Nothing here lists domains across companies.
 */
export type HostRecord = { organisationId: string; hostname: string; domainType: "platform_subdomain" | "customer_custom_domain"; status: string; isPrimary: boolean; redirectToPrimary: boolean };
export type TenantRecord = { slug: string; status: string; primaryHostname: string | null };

export async function domainForHost(normalizedHost: string): Promise<HostRecord | null> {
  const client = await appPool().connect();
  try {
    await client.query("begin");
    await client.query("select set_config('app.host', $1, true)", [normalizedHost]);
    const { rows } = await client.query("select organisation_id, normalized_hostname, domain_type, status, is_primary, redirect_to_primary from tenant_domains where normalized_hostname = $1", [normalizedHost]);
    await client.query("commit");
    const r = rows[0];
    return r ? { organisationId: r.organisation_id, hostname: r.normalized_hostname, domainType: r.domain_type, status: r.status, isPrimary: r.is_primary, redirectToPrimary: r.redirect_to_primary } : null;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function tenantRecord(organisationId: string): Promise<TenantRecord | null> {
  return withTenant(organisationId, async (db) => {
    const o = (await db.query("select slug, status from organisations where id = $1", [organisationId])).rows[0];
    if (!o) return null;
    const p = (await db.query("select normalized_hostname from tenant_domains where is_primary and status = 'active' limit 1")).rows[0];
    return { slug: o.slug, status: o.status, primaryHostname: p?.normalized_hostname ?? null };
  });
}
