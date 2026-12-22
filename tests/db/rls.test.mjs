// Database isolation tests. They run the real migration against a DISPOSABLE database.
// Set TEST_DATABASE_URL to a superuser connection to an empty database (for example a local embedded Postgres).
// Never point this at a hosted project. Without the variable the suite is skipped.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import pg from "pg";

const url = process.env.TEST_DATABASE_URL;
const skip = url ? false : "TEST_DATABASE_URL not set; run against a disposable database";
const migration = readFileSync(new URL("../../sql/0001_init.sql", import.meta.url), "utf8");

const orgA = "11111111-1111-4111-8111-111111111111";
const orgB = "22222222-2222-4222-8222-222222222222";
const siteA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const siteB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const personA = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
const personB = "b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1";

let admin, app;

async function asTenant(org, sql, params = []) {
  const client = await app.connect();
  try {
    await client.query("begin");
    await client.query("select set_config('app.org_id', $1, true)", [org]);
    const result = await client.query(sql, params);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

test.before(async () => {
  if (skip) return;
  admin = new pg.Client({ connectionString: url });
  await admin.connect();
  await admin.query("drop schema public cascade; create schema public; grant all on schema public to public;");
  await admin.query(migration);
  await admin.query("alter role vardren_app login password 'app-test-only'");
  const appUrl = new URL(url);
  appUrl.username = "vardren_app";
  appUrl.password = "app-test-only";
  app = new pg.Pool({ connectionString: appUrl.toString() });

  await admin.query(`insert into organisations (id, legal_name) values ($1, 'Org A Ltd'), ($2, 'Org B Ltd')`, [orgA, orgB]);
  await admin.query(`insert into sites (id, organisation_id, name) values ($1, $2, 'Site A'), ($3, $4, 'Site B')`, [siteA, orgA, siteB, orgB]);
  await admin.query(
    `insert into people (id, organisation_id, identity_subject, display_name, role) values ($1, $2, 'a', 'Asha', 'officer'), ($3, $4, 'b', 'Ben', 'officer')`,
    [personA, orgA, personB, orgB],
  );
  await admin.query(
    `insert into records (organisation_id, site_id, type, reference, title, status, author_id, due_at)
     values ($1, $2, 'lone_worker_check', 'LW-A-1', 'A overdue', 'active', $3, now() - interval '5 minutes'),
            ($1, $2, 'lone_worker_check', 'LW-A-2', 'A not due', 'active', $3, now() + interval '1 hour'),
            ($4, $5, 'lone_worker_check', 'LW-B-1', 'B overdue', 'active', $6, now() - interval '1 minute'),
            ($1, $2, 'incident', 'INC-A-1', 'A incident', 'draft', $3, null)`,
    [orgA, siteA, personA, orgB, siteB, personB],
  );
});

test.after(async () => {
  if (skip) return;
  await app?.end();
  await admin?.end();
});

test("a tenant sees only its own records", { skip }, async () => {
  const a = await asTenant(orgA, "select reference from records order by reference");
  assert.deepEqual(a.rows.map((r) => r.reference), ["INC-A-1", "LW-A-1", "LW-A-2"]);
  const b = await asTenant(orgB, "select reference from records");
  assert.deepEqual(b.rows.map((r) => r.reference), ["LW-B-1"]);
});

test("without a tenant set, nothing is visible", { skip }, async () => {
  const client = await app.connect();
  try {
    const { rows } = await client.query("select count(*)::int as n from records");
    assert.equal(rows[0].n, 0);
  } finally {
    client.release();
  }
});

test("a tenant cannot write a record into another organisation", { skip }, async () => {
  await assert.rejects(
    asTenant(orgA, `insert into records (organisation_id, site_id, type, reference, title, status, author_id) values ($1, $2, 'incident', 'X-1', 'Smuggled', 'draft', $3)`, [orgB, siteB, personB]),
    /row-level security/,
  );
});

test("a tenant cannot change another organisation's record", { skip }, async () => {
  const result = await asTenant(orgA, `update records set title = 'Changed' where reference = 'LW-B-1'`);
  assert.equal(result.rowCount, 0);
  const check = await admin.query(`select title from records where reference = 'LW-B-1'`);
  assert.equal(check.rows[0].title, "B overdue");
});

test("audit events cannot be changed or deleted, even by the application role", { skip }, async () => {
  await asTenant(orgA, `insert into audit_events (organisation_id, action) values ($1, 'test.event')`, [orgA]);
  // Two layers: the application role has no UPDATE or DELETE grant, and the trigger stops the owner too.
  await assert.rejects(asTenant(orgA, `update audit_events set action = 'x'`), /permission denied|append-only/);
  await assert.rejects(asTenant(orgA, `delete from audit_events`), /permission denied|append-only/);
  await assert.rejects(admin.query(`update audit_events set action = 'x'`), /append-only/);
});

test("record versions are insert only for the application role", { skip }, async () => {
  await assert.rejects(asTenant(orgA, `update record_versions set title = 'x'`), /permission denied/);
});

test("the overdue sweep marks due lone-worker checks across organisations and audits them", { skip }, async () => {
  const swept = await app.query("select out_record_id, out_organisation_id from sweep_overdue_lone_workers() order by out_record_id");
  assert.equal(swept.rowCount, 2, "one overdue check in each organisation");
  const orgs = new Set(swept.rows.map((r) => r.out_organisation_id));
  assert.deepEqual([...orgs].sort(), [orgA, orgB].sort());

  const notDue = await asTenant(orgA, `select status from records where reference = 'LW-A-2'`);
  assert.equal(notDue.rows[0].status, "active");
  const overdue = await asTenant(orgA, `select status from records where reference = 'LW-A-1'`);
  assert.equal(overdue.rows[0].status, "overdue");

  const audit = await asTenant(orgA, `select action, detail->>'system' as system from audit_events where action = 'record.overdue'`);
  assert.equal(audit.rows.length, 1);
  assert.equal(audit.rows[0].system, "lone-worker-sweep");
});
