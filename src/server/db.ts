import "server-only";
import { Pool, type PoolClient } from "pg";

let pool: Pool | undefined;

/**
 * One pool per instance. DATABASE_URL may point at a Cloud SQL unix socket:
 * postgres://vardren_app@/vardren?host=/cloudsql/PROJECT:REGION:INSTANCE
 * The password, if any, comes from Secret Manager, never from the repository.
 */
export function getPool(): Pool {
  if (!pool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error("DATABASE_URL is not set");
    const ca = process.env.DATABASE_CA_CERT?.replace(/\\n/g, "\n");
    pool = new Pool({
      connectionString,
      max: Number(process.env.DATABASE_POOL_MAX ?? 5),
      ssl: ca ? { ca, rejectUnauthorized: true } : undefined,
    });
  }
  return pool;
}

/**
 * Runs `work` in a transaction in which row level security sees only `organisationId`.
 * Every tenant query goes through here. The organisation comes from the verified principal, never from the request body.
 */
export async function withTenant<T>(organisationId: string, work: (client: PoolClient) => Promise<T>): Promise<T> {
  if (!/^[0-9a-f-]{36}$/i.test(organisationId)) throw new Error("Invalid organisation id");
  const client = await getPool().connect();
  try {
    await client.query("begin");
    await client.query("select set_config('app.org_id', $1, true)", [organisationId]);
    const result = await work(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
