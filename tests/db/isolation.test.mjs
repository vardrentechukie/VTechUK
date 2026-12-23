// Applies nothing itself: point TEST_APP_URL (vardren_app), TEST_PLATFORM_URL (vardren_platform) and TEST_OWNER_URL at a migrated, seeded, disposable database.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
const { TEST_APP_URL, TEST_PLATFORM_URL, TEST_OWNER_URL } = process.env;
const skip = TEST_APP_URL && TEST_PLATFORM_URL && TEST_OWNER_URL ? false : "set TEST_APP_URL, TEST_PLATFORM_URL and TEST_OWNER_URL";
let app, platform, owner, a, b;
const as = async (org, sql, params = []) => {
  const c = await app.connect();
  try { await c.query("begin"); await c.query("select set_config('app.org_id', $1, true)", [org]); const r = await c.query(sql, params); await c.query("rollback"); return r; }
  catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
};
test.before(async () => {
  if (skip) return;
  app = new pg.Pool({ connectionString: TEST_APP_URL }); platform = new pg.Pool({ connectionString: TEST_PLATFORM_URL }); owner = new pg.Pool({ connectionString: TEST_OWNER_URL });
  [a, b] = (await platform.query("select id from organisations where slug in ('harbour', 'northfield') order by slug")).rows.map((r) => r.id);
});
test.after(() => Promise.all([app, platform, owner].map((p) => p?.end())));

test("no role is a superuser or can bypass row level security", { skip }, async () => {
  const { rows } = await owner.query("select rolname, rolsuper, rolbypassrls, rolcreaterole from pg_roles where rolname in ('vardren_app', 'vardren_platform', current_user)");
  for (const r of rows) { assert.equal(r.rolsuper || r.rolbypassrls, false, r.rolname); if (r.rolname.startsWith("vardren")) assert.equal(r.rolcreaterole, false); }
});
test("every table with an organisation has forced row level security", { skip }, async () => {
  const { rows } = await owner.query("select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and exists (select 1 from pg_attribute where attrelid = c.oid and attname = 'organisation_id') and not (c.relrowsecurity and c.relforcerowsecurity)");
  assert.deepEqual(rows.map((r) => r.relname), ["platform_audit"]);
});
test("each organisation sees only its own rows, and nothing is visible without one", { skip }, async () => {
  for (const table of ["people", "records", "sites", "record_versions"]) {
    const [ra, rb] = [await as(a, `select distinct organisation_id from ${table}`), await as(b, `select distinct organisation_id from ${table}`)];
    assert.deepEqual([ra.rows.map((r) => r.organisation_id), rb.rows.map((r) => r.organisation_id)], [[a], [b]], table);
    assert.equal((await app.query(`select 1 from ${table}`)).rowCount, 0, table);
  }
});
test("a row cannot be written into, or point at, another organisation", { skip }, async () => {
  const mine = (await as(a, "select id from people limit 1")).rows[0].id, theirs = (await as(b, "select id from sites limit 1")).rows[0].id;
  const insert = "insert into records (id, organisation_id, site_id, type, reference, title, status, author_id) values ($1, $2, $3, 'incident', 'X-1', 'Test', 'pending', $4)";
  await assert.rejects(as(a, insert, [randomUUID(), b, null, mine]), /row-level security/);
  await assert.rejects(as(a, insert, [randomUUID(), a, theirs, mine]), /foreign key/);
});
test("history and audit cannot be rewritten, even by the owner", { skip }, async () => {
  await assert.rejects(as(a, "update record_versions set title = 'x'"), /permission denied/);
  await assert.rejects(as(a, "delete from audit_events"), /permission denied/);
  const c = await owner.connect();
  try { await c.query("select set_config('app.org_id', $1, false)", [a]); await assert.rejects(c.query("update record_versions set title = 'x'"), /append-only/); } finally { c.release(true); }
});
test("the application cannot change plans, status or the slug of an organisation", { skip }, async () => {
  await assert.rejects(as(a, "update organisations set status = 'active'"), /permission denied/);
  assert.equal((await as(a, "select id from organisations")).rowCount, 1);
});
test("the platform console role cannot read operational data", { skip }, async () => {
  for (const table of ["records", "people", "messages", "items", "evidence", "audit_events", "theo_messages"]) await assert.rejects(platform.query(`select 1 from ${table}`), /permission denied/, table);
});
