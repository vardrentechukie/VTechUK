import "server-only";
import { z } from "zod";
import { classifyHost, validSlug } from "@/domain/tenant-host";
import { platformPool } from "../db";
import { HttpError, notFoundError } from "../errors";
import { needRecentSignIn, type PlatformAdmin } from "../principal";
import { platformRoot } from "./resolve-tenant";

/**
 * Company addresses, managed from the platform console only. Uses the platform database role.
 * Addresses are never deleted: a disabled row keeps the name, so nobody else can claim it and old links cannot reach another company.
 * Only addresses under the platform's own domain are added here; they need no proof of ownership because the platform owns the domain
 * and the wildcard certificate already covers them. Customers' own domains need DNS verification and are not handled here yet.
 */
export type DomainRow = { id: string; hostname: string; domain_type: string; status: string; is_primary: boolean; created_at: Date; verified_at: Date | null };

export async function domainsFor(organisationId: string): Promise<DomainRow[]> {
  if (!z.uuid().safeParse(organisationId).success) return [];
  return (await platformPool().query<DomainRow>(
    "select id, normalized_hostname as hostname, domain_type, status, is_primary, created_at, verified_at from tenant_domains where organisation_id = $1 order by is_primary desc, status = 'active' desc, created_at",
    [organisationId])).rows;
}

const audit = (a: PlatformAdmin, what: string, org: string, detail: object) =>
  platformPool().query("insert into platform_audit (actor, action, organisation_id, detail) values ($1, $2, $3, $4)", [a.email, what, org, JSON.stringify(detail)]);

/** Runs a few statements as one, so a company never ends up with two primary addresses or none half way through. */
async function together<T>(work: (q: (sql: string, values: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>) => Promise<T>): Promise<T> {
  const client = await platformPool().connect();
  try {
    await client.query("begin");
    const out = await work((sql, values) => client.query(sql, values));
    await client.query("commit");
    return out;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

const label = z.string().trim().toLowerCase().refine(validSlug, "Use 3 to 40 lower-case letters, numbers and single dashes. Names such as www, app, admin and help are kept for Vardren.");
const ids = z.object({ org: z.uuid(), id: z.uuid() });

export const domainActions = {
  "domain.add": { schema: z.object({ org: z.uuid(), label }),
    run: async (a: PlatformAdmin, i: { org: string; label: string }) => {
      needRecentSignIn(a);
      const root = platformRoot(), hostname = `${i.label}.${root}`;
      // The same rule the router uses decides whether this is a company address at all.
      if (classifyHost(hostname, root).kind !== "platform_subdomain") throw new HttpError(400, "That address cannot be used for a company.");
      return together(async (q) => {
        const org = (await q("select status from organisations where id = $1 for update", [i.org])).rows[0];
        if (!org) throw notFoundError("That organisation");
        const taken = (await q("select organisation_id, status from tenant_domains where normalized_hostname = $1", [hostname])).rows[0];
        if (taken) throw new HttpError(409, taken.organisation_id === i.org ? (taken.status === "disabled" ? "This company already has that address, turned off. Turn it back on in the list." : "This company already has that address.") : "That address belongs to another company, now or in the past, so it cannot be reused.");
        const primary = !(await q("select 1 from tenant_domains where organisation_id = $1 and is_primary and status = 'active'", [i.org])).rowCount;
        const row = (await q(
          `insert into tenant_domains (organisation_id, hostname, normalized_hostname, domain_type, status, is_primary, verification_method, verified_at, tls_status)
           values ($1, $2, $2, 'platform_subdomain', 'active', $3, 'platform', now(), 'active') returning id`, [i.org, hostname, primary])).rows[0];
        await audit(a, "domain.added", i.org, { hostname, primary });
        return { id: row.id as string, hostname };
      }).catch((error: { code?: string }) => { if (error.code === "23505") throw new HttpError(409, "That address was taken a moment ago. Choose another."); throw error; });
    } },
  "domain.primary": { schema: ids,
    run: async (a: PlatformAdmin, i: { org: string; id: string }) => {
      needRecentSignIn(a);
      await together(async (q) => {
        const d = (await q("select normalized_hostname, status from tenant_domains where id = $1 and organisation_id = $2 for update", [i.id, i.org])).rows[0];
        if (!d) throw notFoundError("That address");
        if (d.status !== "active") throw new HttpError(409, "Turn the address on before making it the main one.");
        await q("update tenant_domains set is_primary = false, updated_at = now() where organisation_id = $1 and is_primary and id <> $2", [i.org, i.id]);
        await q("update tenant_domains set is_primary = true, updated_at = now() where id = $1", [i.id]);
        await audit(a, "domain.made_primary", i.org, { hostname: d.normalized_hostname });
      });
    } },
  "domain.disable": { schema: ids,
    run: async (a: PlatformAdmin, i: { org: string; id: string }) => {
      needRecentSignIn(a);
      await together(async (q) => {
        const d = (await q("update tenant_domains set status = 'disabled', is_primary = false, updated_at = now() where id = $1 and organisation_id = $2 and status = 'active' returning normalized_hostname, is_primary", [i.id, i.org])).rows[0];
        if (!d) throw notFoundError("That address");
        // If the main address was turned off, the oldest other working address takes over, so links keep a place to land.
        const next = (await q("update tenant_domains set is_primary = true, updated_at = now() where id = (select id from tenant_domains where organisation_id = $1 and status = 'active' order by created_at limit 1) and not exists (select 1 from tenant_domains where organisation_id = $1 and is_primary and status = 'active') returning normalized_hostname", [i.org])).rows[0];
        await audit(a, "domain.disabled", i.org, { hostname: d.normalized_hostname, newPrimary: next?.normalized_hostname ?? null });
      });
    } },
  "domain.enable": { schema: ids,
    run: async (a: PlatformAdmin, i: { org: string; id: string }) => {
      needRecentSignIn(a);
      await together(async (q) => {
        // Only an address that was proven before can come back. A rejected or never-verified one cannot be switched on here.
        const d = (await q("update tenant_domains set status = 'active', updated_at = now() where id = $1 and organisation_id = $2 and status = 'disabled' and verified_at is not null returning normalized_hostname", [i.id, i.org])).rows[0];
        if (!d) throw notFoundError("That address");
        await q("update tenant_domains set is_primary = true where id = $1 and not exists (select 1 from tenant_domains where organisation_id = $2 and is_primary and status = 'active')", [i.id, i.org]);
        await audit(a, "domain.enabled", i.org, { hostname: d.normalized_hostname });
      });
    } },
} as const;
