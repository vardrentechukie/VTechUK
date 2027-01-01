// Facilities management tables: one company can never read, write or link to another company's facilities data, and deleting an
// organisation removes all of it. Against a migrated, disposable database, like the other database tests.
import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { randomBytes } from "node:crypto";
const { TEST_APP_URL, TEST_PLATFORM_URL, TEST_OWNER_URL } = process.env;
const skip = TEST_APP_URL && TEST_PLATFORM_URL && TEST_OWNER_URL ? false : "set TEST_APP_URL, TEST_PLATFORM_URL and TEST_OWNER_URL";
const run = randomBytes(4).toString("hex");
const tables = ["fm_assets", "statutory_schedules", "work_orders", "fm_contractors", "rams", "permits_to_work", "asbestos_register", "legionella_logs", "fgas_assets"];
let app, platform, owner, a, b;

/** Runs `fn` as the application, inside one organisation, and rolls back. */
async function as(org, fn) {
  const c = await app.connect();
  try { await c.query("begin"); await c.query("select set_config('app.org_id', $1, true)", [org.id]); return await fn(c); }
  finally { await c.query("rollback").catch(() => {}); c.release(); }
}
/** An organisation with a person, a site and one row in every facilities table, written through the application role. */
async function make(slug) {
  const id = (await platform.query("insert into organisations (slug, legal_name) values ($1, $2) returning id", [slug, `Test ${slug}`])).rows[0].id;
  const c = await app.connect(), o = { id };
  try {
    await c.query("begin"); await c.query("select set_config('app.org_id', $1, true)", [id]);
    const one = async (sql, args) => (await c.query(sql, args)).rows[0].id;
    o.person = await one("insert into people (organisation_id, email, display_name, role) values ($2, $1, 'Test Person', 'administrator') returning id", [`p@${slug}.example`, id]);
    o.other = await one("insert into people (organisation_id, email, display_name, role) values ($2, $1, 'Second Person', 'supervisor') returning id", [`q@${slug}.example`, id]);
    o.site = await one("insert into sites (organisation_id, name) values ($1, 'Test Site') returning id", [id]);
    o.contractor = await one("insert into fm_contractors (name, insurance_expires) values ('Test Contractor', current_date + 100) returning id", []);
    o.asset = await one("insert into fm_assets (site_id, name, tag, created_by) values ($1, 'Boiler', $2, $3) returning id", [o.site, `T-${slug}`.toUpperCase().slice(0, 40), o.person]);
    o.schedule = await one("insert into statutory_schedules (site_id, asset_id, regime, title) values ($1, $2, 'gas', 'Gas safety') returning id", [o.site, o.asset]);
    o.work = await one("insert into work_orders (reference, site_id, asset_id, title, priority, source, sla_due_at, raised_by) values ($1, $2, $3, 'Leak', 'P2', 'office', now() + interval '4 hours', $4) returning id", [`WO-${slug}`, o.site, o.asset, o.person]);
    o.rams = await one("insert into rams (contractor_id, site_id, title, submitted_by) values ($1, $2, 'Roof work', $3) returning id", [o.contractor, o.site, o.person]);
    o.permit = await one("insert into permits_to_work (reference, site_id, contractor_id, rams_id, type, description, valid_from, valid_until, created_by) values ($1, $2, $3, $4, 'Working at height', 'Roof', now(), now() + interval '4 hours', $5) returning id", [`PTW-${slug}`, o.site, o.contractor, o.rams, o.person]);
    await c.query("insert into asbestos_register (site_id, zone, material, risk_score) values ($1, 'Plant room', 'Lagging', 12)", [o.site]);
    await c.query("insert into legionella_logs (site_id, outlet, outlet_type, temp_c, compliant, taken_by, work_order_id) values ($1, 'Kitchen hot', 'hot', 44, false, $2, $3)", [o.site, o.person, o.work]);
    await c.query("insert into fgas_assets (site_id, name, refrigerant, charge_kg, gwp, co2e_tonnes) values ($1, 'AC unit', 'R410A', 10, 2088, 20.88)", [o.site]);
    await c.query("commit");
  } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
  return o;
}
const counts = async (org) => {
  const c = await owner.connect();
  try {
    await c.query("begin"); await c.query("select set_config('app.org_id', $1, true)", [org]);
    const out = {};
    for (const t of tables) out[t] = Number((await c.query(`select count(*) from ${t} where organisation_id = $1`, [org])).rows[0].count);
    return out;
  } finally { await c.query("rollback"); c.release(); }
};

test.before(async () => {
  if (skip) return;
  app = new pg.Pool({ connectionString: TEST_APP_URL }); platform = new pg.Pool({ connectionString: TEST_PLATFORM_URL }); owner = new pg.Pool({ connectionString: TEST_OWNER_URL });
  a = await make(`fa${run}`); b = await make(`fb${run}`);
});
test.after(async () => { if (!skip) await Promise.all([app, platform, owner].map((p) => p?.end())); });

test("every facilities table has forced row level security", { skip }, async () => {
  const r = (await owner.query("select relname, relrowsecurity, relforcerowsecurity from pg_class where relname = any($1)", [[...tables, "shift_notice_log"]])).rows;
  assert.equal(r.length, tables.length + 1);
  for (const t of r) assert.ok(t.relrowsecurity && t.relforcerowsecurity, `${t.relname} must force row level security`);
});

test("each company sees only its own facilities rows", { skip }, async () => {
  for (const t of tables) {
    const mine = await as(a, async (c) => (await c.query(`select organisation_id from ${t}`)).rows);
    assert.equal(mine.length, 1, t);
    assert.ok(mine.every((r) => r.organisation_id === a.id), t);
  }
  assert.equal(await as(a, async (c) => (await c.query("select 1 from work_orders where id = $1", [b.work])).rowCount), 0);
});

test("no query reaches facilities rows without an organisation set", { skip }, async () => {
  const c = await app.connect();
  try { for (const t of tables) assert.equal((await c.query(`select 1 from ${t}`)).rowCount, 0, t); } finally { c.release(); }
});

test("rows cannot be written into, or moved to, another company", { skip }, async () => {
  await as(a, (c) => assert.rejects(c.query("insert into fm_contractors (organisation_id, name) values ($1, 'Intruder')", [b.id]), /row-level security/));
  await as(a, async (c) => assert.equal((await c.query("update work_orders set title = 'Hijacked' where id = $1", [b.work])).rowCount, 0));
  await as(a, (c) => assert.rejects(c.query("update permits_to_work set organisation_id = $1 where id = $2", [b.id, a.permit]), /row-level security/));
});

test("links to another company's site, asset, contractor, RAMS or person are refused by the composite keys", { skip }, async () => {
  const refused = (sql, args) => as(a, (c) => assert.rejects(c.query(sql, args), (e) => e.code === "23503" || /row-level security/.test(e.message)));
  await refused("insert into fm_assets (site_id, name, tag) values ($1, 'Cross link', 'XTAG1')", [b.site]);
  await refused("insert into statutory_schedules (site_id, asset_id, regime, title) values ($1, $2, 'gas', 'Cross link')", [a.site, b.asset]);
  await refused("insert into work_orders (reference, site_id, title, priority, source, sla_due_at, contractor_id) values ('WO-X1', $1, 'Cross link', 'P3', 'office', now(), $2)", [a.site, b.contractor]);
  await refused("insert into work_orders (reference, site_id, title, priority, source, sla_due_at, assigned_to) values ('WO-X2', $1, 'Cross link', 'P3', 'office', now(), $2)", [a.site, b.person]);
  await refused("insert into permits_to_work (reference, site_id, rams_id, type, description, valid_from, valid_until, created_by) values ('PTW-X', $1, $2, 'Hot works', 'Cross link', now(), now() + interval '1 hour', $3)", [a.site, b.rams, a.person]);
  await refused("insert into legionella_logs (site_id, outlet, outlet_type, temp_c, compliant, taken_by, work_order_id) values ($1, 'X', 'cold', 10, true, $2, $3)", [a.site, a.person, b.work]);
  await refused("update work_orders set asset_id = $1 where id = $2", [b.asset, a.work]);
});

test("the application cannot delete facilities records, and water readings cannot be changed", { skip }, async () => {
  await as(a, (c) => assert.rejects(c.query("delete from work_orders where id = $1", [a.work]), /permission denied/));
  await as(a, (c) => assert.rejects(c.query("update legionella_logs set temp_c = 55"), /permission denied/));
});

test("asset tags are unique within a company, but two companies may use the same tag", { skip }, async () => {
  const tag = `SHARED-${run}`.toUpperCase();
  await as(a, async (c) => {
    await c.query("insert into fm_assets (site_id, name, tag) values ($1, 'One', $2)", [a.site, tag]);
    await assert.rejects(c.query("insert into fm_assets (site_id, name, tag) values ($1, 'Two', $2)", [a.site, tag]), { code: "23505" });
  });
  await as(b, (c) => c.query("insert into fm_assets (site_id, name, tag) values ($1, 'One', $2)", [b.site, tag]));
});

test("deleting an organisation removes all its facilities data and leaves the other company's", { skip }, async () => {
  await platform.query("update organisations set status = 'suspended' where id = $1", [a.id]);
  const r = (await platform.query("select delete_organisation($1, $2) as r", [a.id, `fa${run}`])).rows[0].r;
  assert.ok(r.rows.work_orders >= 1 && r.rows.permits_to_work >= 1);
  assert.ok(Object.values(await counts(a.id)).every((n) => n === 0));
  assert.ok(Object.values(await counts(b.id)).every((n) => n === 1));
});
