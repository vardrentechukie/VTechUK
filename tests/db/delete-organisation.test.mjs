// Deleting a whole organisation, against a migrated, disposable database.
// Needs TEST_APP_URL (vardren_app), TEST_PLATFORM_URL and TEST_OWNER_URL, as the other database tests do.
import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { randomBytes } from "node:crypto";
const { TEST_APP_URL, TEST_PLATFORM_URL, TEST_OWNER_URL } = process.env;
const skip = TEST_APP_URL && TEST_PLATFORM_URL && TEST_OWNER_URL ? false : "set TEST_APP_URL, TEST_PLATFORM_URL and TEST_OWNER_URL";
const run = randomBytes(4).toString("hex");
let app, platform, owner, gone, kept;

/** A small organisation with a person, a site, a domain and append-only history, made as that organisation through the owner. */
async function make(slug) {
  const id = (await platform.query("insert into organisations (slug, legal_name) values ($1, $2) returning id", [slug, `Test ${slug}`])).rows[0].id;
  const c = await owner.connect();
  try {
    await c.query("begin"); await c.query("select set_config('app.org_id', $1, true)", [id]);
    const person = (await c.query("insert into people (organisation_id, email, display_name, role) values ($1, $2, 'Test Person', 'administrator') returning id", [id, `p@${slug}.example`])).rows[0].id;
    await c.query("insert into sites (organisation_id, name) values ($1, 'Test Site')", [id]);
    await c.query("insert into audit_events (organisation_id, actor_id, action, target_type, target_id, detail) values ($1, $2, 'test.made', 'person', $2, '{}')", [id, person]);
    await c.query("commit");
  } finally { c.release(); }
  await platform.query("insert into tenant_domains (organisation_id, hostname, normalized_hostname, domain_type, status, is_primary, verified_at) values ($1, $2, $2, 'platform_subdomain', 'active', true, now())", [id, `${slug}.vardren.co.uk`]);
  return id;
}
const rows = async (id) => {
  const c = await owner.connect();
  try {
    await c.query("begin"); await c.query("select set_config('app.org_id', $1, true)", [id]);
    const n = async (t) => Number((await c.query(`select count(*) from ${t} where organisation_id = $1`, [id])).rows[0].count);
    return { people: await n("people"), sites: await n("sites"), audit: await n("audit_events"), domains: await n("tenant_domains") };
  } finally { await c.query("rollback"); c.release(); }
};

test.before(async () => {
  if (skip) return;
  app = new pg.Pool({ connectionString: TEST_APP_URL }); platform = new pg.Pool({ connectionString: TEST_PLATFORM_URL }); owner = new pg.Pool({ connectionString: TEST_OWNER_URL });
  gone = await make(`dg${run}`); kept = await make(`dk${run}`);
});
test.after(async () => { if (!skip) await Promise.all([app, platform, owner].map((p) => p?.end())); });

test("nothing is deleted while the organisation is active, or when the code is wrong", { skip }, async () => {
  await assert.rejects(platform.query("select delete_organisation($1, $2)", [gone, `dg${run}`]), { code: "55000" });
  await platform.query("update organisations set status = 'suspended' where id = $1", [gone]);
  await assert.rejects(platform.query("select delete_organisation($1, $2)", [gone, `dk${run}`]), { code: "22023" });
  assert.deepEqual(await rows(gone), { people: 1, sites: 1, audit: 1, domains: 1 });
});

test("only the platform role can delete, never the application", { skip }, async () => {
  await assert.rejects(app.query("select delete_organisation($1, $2)", [gone, `dg${run}`]), /permission denied/);
});

test("a suspended organisation with the right code goes completely, history included, and the others stay", { skip }, async () => {
  const r = (await platform.query("select delete_organisation($1, $2) as r", [gone, `dg${run}`])).rows[0].r;
  assert.equal(r.slug, `dg${run}`); assert.ok(r.rows.people >= 1 && r.rows.audit_events >= 1);
  assert.equal((await platform.query("select count(*) from organisations where id = $1", [gone])).rows[0].count, "0");
  assert.deepEqual(await rows(gone), { people: 0, sites: 0, audit: 0, domains: 0 });
  assert.deepEqual(await rows(kept), { people: 1, sites: 1, audit: 1, domains: 1 });
});

test("history stays append-only for every other organisation, even with the deletion flag set", { skip }, async () => {
  const c = await owner.connect();
  try {
    await c.query("begin");
    await c.query("select set_config('app.org_id', $1, true), set_config('app.deleting_org', $2, true)", [kept, gone]);
    await assert.rejects(c.query("delete from audit_events where organisation_id = $1", [kept]), /append-only/);
  } finally { await c.query("rollback").catch(() => {}); c.release(); }
});
