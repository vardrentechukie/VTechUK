import "server-only";
import { randomInt } from "node:crypto";
import { can, readScope } from "@/domain/access";
import { allowedTransition, isFinal, type RecordStatus } from "@/domain/lifecycle";
import { nextDueAt } from "@/domain/lone-worker";
import { amendRecordInput, createRecordInput, referencePrefix, transitionInput, type RecordType } from "@/domain/record-input";
import { HttpError } from "./errors";
import { getPool, withTenant } from "./db";
import type { Principal } from "./principal";
import type { PoolClient } from "pg";

export type RecordSummary = {
  id: string;
  reference: string;
  type: RecordType;
  title: string;
  status: RecordStatus;
  siteId: string | null;
  siteName: string | null;
  authorId: string;
  authorName: string;
  dueAt: string | null;
  version: number;
  updatedAt: string;
};

export type RecordDetail = RecordSummary & {
  body: string;
  versions: { version: number; title: string; body: string; status: string; reason: string; changedBy: string; createdAt: string }[];
  audit: { action: string; actor: string | null; createdAt: string; detail: unknown }[];
};

const summarySql = `
  select r.id, r.reference, r.type, r.title, r.status, r.site_id, s.name as site_name,
         r.author_id, p.display_name as author_name, r.due_at, r.version, r.updated_at, r.body
    from records r
    join people p on p.id = r.author_id
    left join sites s on s.id = r.site_id`;

function toSummary(row: Record<string, unknown>): RecordSummary {
  return {
    id: row.id as string,
    reference: row.reference as string,
    type: row.type as RecordType,
    title: row.title as string,
    status: row.status as RecordStatus,
    siteId: (row.site_id as string | null) ?? null,
    siteName: (row.site_name as string | null) ?? null,
    authorId: row.author_id as string,
    authorName: row.author_name as string,
    dueAt: row.due_at ? new Date(row.due_at as string).toISOString() : null,
    version: row.version as number,
    updatedAt: new Date(row.updated_at as string).toISOString(),
  };
}

/** The scope a person may read, as SQL. Returns a clause and its parameters. */
function scopeClause(p: Principal, startAt: number): { sql: string; params: unknown[] } {
  const scope = readScope(p);
  if (scope.kind === "all") return { sql: "true", params: [] };
  if (scope.kind === "own") return { sql: `r.author_id = $${startAt}`, params: [scope.personId] };
  if (scope.siteIds.length === 0) return { sql: "false", params: [] };
  return { sql: `r.site_id = any($${startAt}::uuid[])`, params: [[...scope.siteIds]] };
}

export async function listRecords(p: Principal, filter: { type?: RecordType; onlyOpen?: boolean } = {}): Promise<RecordSummary[]> {
  if (!can(p.role, "record.read")) throw new HttpError(403, "You cannot read records");
  return withTenant(p.organisationId, async (client) => {
    const scope = scopeClause(p, 1);
    const params: unknown[] = [...scope.params];
    let where = `r.organisation_id = current_setting('app.org_id')::uuid and (${scope.sql})`;
    if (filter.type) {
      params.push(filter.type);
      where += ` and r.type = $${params.length}`;
    }
    if (filter.onlyOpen) where += ` and r.status in ('pending', 'active', 'overdue')`;
    const { rows } = await client.query(`${summarySql} where ${where} order by r.updated_at desc limit 200`, params);
    return rows.map(toSummary);
  });
}

export async function getRecord(p: Principal, id: string): Promise<RecordDetail> {
  if (!can(p.role, "record.read")) throw new HttpError(403, "You cannot read records");
  return withTenant(p.organisationId, async (client) => {
    const scope = scopeClause(p, 2);
    const { rows } = await client.query(`${summarySql} where r.id = $1 and (${scope.sql})`, [id, ...scope.params]);
    if (rows.length === 0) throw new HttpError(404, "Record not found");
    const versions = await client.query(
      `select version, title, body, status, reason, changed_by, created_at from record_versions where record_id = $1 order by version desc`,
      [id],
    );
    const audit = await client.query(
      `select a.action, a.detail, a.created_at, p.display_name as actor
         from audit_events a left join people p on p.id = a.actor_id
        where a.record_id = $1 order by a.id desc limit 50`,
      [id],
    );
    const summary = toSummary(rows[0]);
    return {
      ...summary,
      body: rows[0].body as string,
      versions: versions.rows.map((v) => ({
        version: v.version,
        title: v.title,
        body: v.body,
        status: v.status,
        reason: v.reason,
        changedBy: v.changed_by,
        createdAt: new Date(v.created_at).toISOString(),
      })),
      audit: audit.rows.map((a) => ({ action: a.action, actor: a.actor, createdAt: new Date(a.created_at).toISOString(), detail: a.detail })),
    };
  });
}

async function audit(client: PoolClient, orgId: string, actorId: string | null, action: string, recordId: string, detail: object) {
  await client.query(
    `insert into audit_events (organisation_id, actor_id, action, record_id, detail) values ($1, $2, $3, $4, $5)`,
    [orgId, actorId, action, recordId, JSON.stringify(detail)],
  );
}

export async function createRecord(p: Principal, raw: unknown): Promise<{ id: string; reference: string }> {
  if (!can(p.role, "record.create")) throw new HttpError(403, "You cannot create records");
  const parsed = createRecordInput.safeParse(raw);
  if (!parsed.success) throw new HttpError(400, "Check the form", parsed.error.issues.map((i) => ({ path: i.path, message: i.message })));
  const input = parsed.data;
  if (input.siteId && p.role === "officer" && !p.siteIds.includes(input.siteId)) throw new HttpError(403, "You are not assigned to that site");

  const now = new Date();
  const status: RecordStatus = input.type === "lone_worker_check" ? "active" : "draft";
  const dueAt = input.type === "lone_worker_check" && input.checkInMinutes ? nextDueAt(now, input.checkInMinutes) : null;

  return withTenant(p.organisationId, async (client) => {
    const reference = `${referencePrefix[input.type]}-${now.getUTCFullYear()}-${randomInt(0, 1_000_000).toString().padStart(6, "0")}`;
    const { rows } = await client.query<{ id: string }>(
      `insert into records (organisation_id, site_id, type, reference, title, body, status, author_id, due_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
      [p.organisationId, input.siteId, input.type, reference, input.title, input.body, status, p.personId, dueAt],
    );
    const id = rows[0].id;
    await client.query(
      `insert into record_versions (organisation_id, record_id, version, title, body, status, changed_by, reason)
       values ($1, $2, 1, $3, $4, $5, $6, 'Created')`,
      [p.organisationId, id, input.title, input.body, status, p.personId],
    );
    await audit(client, p.organisationId, p.personId, "record.created", id, { type: input.type, reference });
    return { id, reference };
  });
}

/** Moves a record through the lifecycle. Each move is a new version, and it is audited. */
export async function transitionRecord(p: Principal, id: string, raw: unknown): Promise<void> {
  const parsed = transitionInput.safeParse(raw);
  if (!parsed.success) throw new HttpError(400, "Choose a valid next state");
  const to = parsed.data.to as RecordStatus;

  await withTenant(p.organisationId, async (client) => {
    const scope = scopeClause(p, 2);
    const { rows } = await client.query(
      `select id, author_id, status, title, body, version from records r where r.id = $1 and (${scope.sql}) for update`,
      [id, ...scope.params],
    );
    if (rows.length === 0) throw new HttpError(404, "Record not found");
    const row = rows[0];
    const from = row.status as RecordStatus;
    const isAuthor = row.author_id === p.personId;
    const asAuthor = isAuthor && allowedTransition(from, to, "author");
    const asReviewer = can(p.role, "record.review") && allowedTransition(from, to, "reviewer");
    if (!asAuthor && !asReviewer) throw new HttpError(409, `This record cannot move from ${from} to ${to} for you`);

    const nextVersion = row.version + 1;
    await client.query(`update records set status = $2, version = $3, updated_at = now() where id = $1`, [id, to, nextVersion]);
    await client.query(
      `insert into record_versions (organisation_id, record_id, version, title, body, status, changed_by, reason)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [p.organisationId, id, nextVersion, row.title, row.body, to, p.personId, `Status changed from ${from} to ${to}`],
    );
    await audit(client, p.organisationId, p.personId, "record.status", id, { from, to });
  });
}

/** Corrections never overwrite history: the old version stays, and the new one carries the reason. */
export async function amendRecord(p: Principal, id: string, raw: unknown): Promise<void> {
  if (!can(p.role, "record.amend")) throw new HttpError(403, "You cannot amend records");
  const parsed = amendRecordInput.safeParse(raw);
  if (!parsed.success) throw new HttpError(400, "Check the amendment", parsed.error.issues.map((i) => ({ path: i.path, message: i.message })));
  const input = parsed.data;

  await withTenant(p.organisationId, async (client) => {
    const scope = scopeClause(p, 2);
    const { rows } = await client.query(
      `select id, status, title, body, version from records r where r.id = $1 and (${scope.sql}) for update`,
      [id, ...scope.params],
    );
    if (rows.length === 0) throw new HttpError(404, "Record not found");
    const before = rows[0];
    const nextVersion = before.version + 1;
    await client.query(`update records set title = $2, body = $3, version = $4, updated_at = now() where id = $1`, [id, input.title, input.body, nextVersion]);
    await client.query(
      `insert into record_versions (organisation_id, record_id, version, title, body, status, changed_by, reason)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [p.organisationId, id, nextVersion, input.title, input.body, before.status, p.personId, input.reason],
    );
    await audit(client, p.organisationId, p.personId, "record.amended", id, {
      previous: { title: before.title, body: before.body, version: before.version },
      final: isFinal(before.status as RecordStatus),
    });
  });
}

/**
 * Overdue lone-worker checks across every organisation. Runs as the job, not as a person.
 * The database function owns the cross-tenant access and writes its own audit events.
 */
export async function sweepOverdueLoneWorkers(): Promise<number> {
  const { rowCount } = await getPool().query("select * from sweep_overdue_lone_workers()");
  return rowCount ?? 0;
}
