// Overtime bands, charge rates, credit notes and TUPE transfers: one company never reads, writes or links to another's, and deleting an
// organisation removes them. Against a migrated, disposable database, like the other database tests.
import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { randomBytes } from "node:crypto";
const { TEST_APP_URL, TEST_PLATFORM_URL, TEST_OWNER_URL } = process.env;
const skip = TEST_APP_URL && TEST_PLATFORM_URL && TEST_OWNER_URL ? false : "set TEST_APP_URL, TEST_PLATFORM_URL and TEST_OWNER_URL";
const run = randomBytes(4).toString("hex");
const tables = ["overtime_bands", "charge_rates", "tupe_transfers", "tupe_employees"];
let app, platform, owner, a, b;

async function as(org, fn) {
  const c = await app.connect();
  try { await c.query("begin"); await c.query("select set_config('app.org_id', $1, true)", [org.id]); return await fn(c); }
  finally { await c.query("rollback").catch(() => {}); c.release(); }
}
async function make(slug) {
  const id = (await platform.query("insert into organisations (slug, legal_name) values ($1, $2) returning id", [slug, `Test ${slug}`])).rows[0].id;
  const c = await app.connect(), o = { id };
  try {
    await c.query("begin"); await c.query("select set_config('app.org_id', $1, true)", [id]);
    const one = async (sql, args) => (await c.query(sql, args)).rows[0].id;
    o.person = await one("insert into people (organisation_id, email, display_name, role) values ($1, $2, 'Test Person', 'administrator') returning id", [id, `p@${slug}.example`]);
    o.site = await one("insert into sites (organisation_id, name) values ($1, 'Test Site') returning id", [id]);
    o.client = await one("insert into items (organisation_id, kind, reference, title, status, data, created_by) values ($1, 'client', $2, 'Client Ltd', 'active', '{}', $3) returning id", [id, `CLI-${slug}`, o.person]);
    o.band = await one("insert into overtime_bands (name, site_id, after_weekly_minutes, multiplier) values ('Band 1', $1, 2400, 1.25) returning id", [o.site]);
    o.charge = await one("insert into charge_rates (client_id, site_id, hourly_pence, starts_on) values ($1, $2, 2150, current_date) returning id", [o.client, o.site]);
    o.transfer = await one("insert into tupe_transfers (reference, direction, counterparty_name, transfer_date, target_site_id, created_by) values ($1, 'in', 'Old Guarding Ltd', current_date + 40, $2, $3) returning id", [`TUPE-${slug}`, o.site, o.person]);
    o.employee = await one("insert into tupe_employees (transfer_id, full_name, email, continuous_service_date, protected_hourly_pence) values ($1, 'Amira Khan', 'amira@example.com', '2019-04-03', 1385) returning id", [o.transfer]);
    await c.query("commit");
  } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
  return o;
}
const counts = async (org) => {
  const c = await owner.connect();
  try { await c.query("begin"); await c.query("select set_config('app.org_id', $1, true)", [org]); const out = {}; for (const t of tables) out[t] = Number((await c.query(`select count(*) from ${t} where organisation_id = $1`, [org])).rows[0].count); return out; }
  finally { await c.query("rollback"); c.release(); }
};

test.before(async () => {
  if (skip) return;
  app = new pg.Pool({ connectionString: TEST_APP_URL }); platform = new pg.Pool({ connectionString: TEST_PLATFORM_URL }); owner = new pg.Pool({ connectionString: TEST_OWNER_URL });
  a = await make(`ta${run}`); b = await make(`tb${run}`);
});
test.after(async () => { if (!skip) await Promise.all([app, platform, owner].map((p) => p?.end())); });

test("the new tables force row level security", { skip }, async () => {
  const r = (await owner.query("select relname, relrowsecurity, relforcerowsecurity from pg_class where relname = any($1)", [[...tables, "credit_notes"]])).rows;
  assert.equal(r.length, tables.length + 1);
  for (const t of r) assert.ok(t.relrowsecurity && t.relforcerowsecurity, t.relname);
});

test("each company sees only its own bands, charge rates and transfers, and nothing without a company set", { skip }, async () => {
  for (const t of tables) { const rows = await as(a, async (c) => (await c.query(`select organisation_id from ${t}`)).rows); assert.equal(rows.length, 1, t); assert.equal(rows[0].organisation_id, a.id, t); }
  const c = await app.connect();
  try { for (const t of tables) assert.equal((await c.query(`select 1 from ${t}`)).rowCount, 0, t); } finally { c.release(); }
});

test("rows cannot be written into another company, and updates across companies touch nothing", { skip }, async () => {
  await as(a, (c) => assert.rejects(c.query("insert into overtime_bands (organisation_id, name, after_weekly_minutes, multiplier) values ($1, 'Planted', 0, 2)", [b.id]), /row-level security/));
  await as(a, async (c) => assert.equal((await c.query("update charge_rates set hourly_pence = 1 where id = $1", [b.charge])).rowCount, 0));
  await as(a, async (c) => assert.equal((await c.query("update tupe_employees set protected_hourly_pence = 1 where id = $1", [b.employee])).rowCount, 0));
});

test("links to another company's site, client, transfer or person are refused by the composite keys", { skip }, async () => {
  const refused = (sql, args) => as(a, (c) => assert.rejects(c.query(sql, args), (e) => e.code === "23503"));
  await refused("insert into overtime_bands (name, site_id, after_weekly_minutes, multiplier) values ('X band', $1, 0, 1.5)", [b.site]);
  await refused("insert into charge_rates (client_id, hourly_pence, starts_on) values ($1, 100, current_date)", [b.client]);
  await refused("insert into charge_rates (client_id, site_id, hourly_pence, starts_on) values ($1, $2, 100, current_date)", [a.client, b.site]);
  await refused("insert into tupe_employees (transfer_id, full_name, email, continuous_service_date, protected_hourly_pence) values ($1, 'Cross Link', 'x@example.com', '2020-01-01', 1200)", [b.transfer]);
  await refused("update tupe_employees set person_id = $1 where id = $2", [b.person, a.employee]);
  await refused("update people set tupe_transfer_id = $1 where id = $2", [b.transfer, a.person]);
});

test("rules the database keeps: band multipliers between 1 and 4, a completed transfer records who completed it, credit notes never change", { skip }, async () => {
  await as(a, (c) => assert.rejects(c.query("insert into overtime_bands (name, after_weekly_minutes, multiplier) values ('Too much', 0, 5)"), { code: "23514" }));
  await as(a, (c) => assert.rejects(c.query("update tupe_transfers set status = 'completed' where id = $1", [a.transfer]), { code: "23514" }));
  await as(a, (c) => assert.rejects(c.query("update credit_notes set reason = 'changed'"), /permission denied/));
  await as(a, (c) => assert.rejects(c.query("delete from tupe_transfers"), /permission denied/));
});

test("deleting an organisation removes its bands, charge rates and transfers, and leaves the other company's", { skip }, async () => {
  await platform.query("update organisations set status = 'suspended' where id = $1", [a.id]);
  await platform.query("select delete_organisation($1, $2)", [a.id, `ta${run}`]);
  assert.ok(Object.values(await counts(a.id)).every((n) => n === 0));
  assert.ok(Object.values(await counts(b.id)).every((n) => n === 1));
});
