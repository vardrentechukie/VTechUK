import "server-only";
import { Pool, type PoolClient } from "pg";

const shared = globalThis as typeof globalThis & { vardrenPools?: Record<string, Pool> };
const pools = (shared.vardrenPools ??= {});

function pool(variable: "DATABASE_URL" | "PLATFORM_DATABASE_URL"): Pool {
  if (!pools[variable]) {
    const connectionString = process.env[variable];
    if (!connectionString) throw new Error(`${variable} is not set`);
    pools[variable] = new Pool({ connectionString, max: Number(process.env.DATABASE_POOL_MAX ?? 5) });
    pools[variable].on("error", (error) => console.error("idle database connection failed", error.message));
  }
  return pools[variable];
}
export const appPool = () => pool("DATABASE_URL");
/** The platform console's own role. It has no grant on operational tables. */
export const platformPool = () => pool("PLATFORM_DATABASE_URL");

/** Runs work in one transaction in which row level security shows only this organisation. */
export async function withTenant<T>(organisationId: string, work: (db: PoolClient) => Promise<T>): Promise<T> {
  const client = await appPool().connect();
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

/** The same for the platform console's own tables. */
export async function withPlatform<T>(work: (db: PoolClient) => Promise<T>): Promise<T> {
  const client = await platformPool().connect();
  try {
    await client.query("begin");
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
