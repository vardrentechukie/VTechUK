import "server-only";
import type { PoolClient } from "pg";
import { randomInt } from "node:crypto";
import type { z } from "zod";
import { appPool, withTenant } from "./db";
import { HttpError } from "./errors";
import type { Principal } from "./principal";

export type Ctx = {
  p: Principal; db: PoolClient;
  audit: (action: string, target?: { type: string; id: string | null }, detail?: object) => Promise<void>;
};
export type Action = { schema: z.ZodType; run: (ctx: Ctx, input: never) => Promise<unknown> };

/** One change the application can make: its input rules and its work. Permission checks are the first lines of `run`. */
export const action = <S extends z.ZodType>(schema: S, run: (ctx: Ctx, input: z.output<S>) => Promise<unknown>): Action => ({ schema, run: run as Action["run"] });

export function parse<S extends z.ZodType>(schema: S, raw: unknown): z.output<S> {
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const issues = parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
  throw new HttpError(400, issues[0]?.message ?? "Check the form", { issues });
}

export const inTenant = <T>(p: Principal, work: (ctx: Ctx) => Promise<T>): Promise<T> =>
  withTenant(p.organisationId, (db) => work({ p, db, audit: (name, target, detail) => writeAudit(db, p.organisationId, p.id, name, target, detail) }));

export async function writeAudit(db: PoolClient, org: string, actor: string | null, name: string, target?: { type: string; id: string | null }, detail: object = {}) {
  await db.query("insert into audit_events (organisation_id, actor_id, action, target_type, target_id, detail) values ($1, $2, $3, $4, $5, $6)",
    [org, actor, name, target?.type ?? "", target?.id ?? null, JSON.stringify(detail)]);
}

/** A readable reference such as INC-2026-481203. Unique per organisation, checked before use. */
export async function newReference(db: PoolClient, table: "records" | "items" | "pay_runs" | "pay_rates" | "work_orders" | "permits_to_work" | "tupe_transfers", prefix: string): Promise<string> {
  for (let i = 0; i < 8; i += 1) {
    const reference = `${prefix}-${new Date().getUTCFullYear()}-${randomInt(100_000, 1_000_000)}`;
    if (!(await db.query(`select 1 from ${table} where reference = $1`, [reference])).rowCount) return reference;
  }
  throw new Error("could not find a free reference");
}

/** Counts attempts per key in a fixed window and refuses past the limit. */
export async function limit(key: string, max: number, seconds: number, pool = appPool()): Promise<void> {
  const { rows } = await pool.query(
    `insert into rate_limits as r (key) values ($1) on conflict (key) do update
       set hits = case when r.window_start < now() - make_interval(secs => $2) then 1 else r.hits + 1 end,
           window_start = case when r.window_start < now() - make_interval(secs => $2) then now() else r.window_start end
     returning hits`, [key, seconds]);
  if (rows[0].hits > max) throw new HttpError(429, "Too many attempts. Wait a few minutes and try again.");
}
