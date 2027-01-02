// Data protection tables: one company never reads or writes another's notices, acknowledgements, requests, breaches or DPIA reviews;
// acknowledgements can only be added, never changed or removed; and deleting an organisation removes them all.
import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { randomBytes, randomUUID } from "node:crypto";
const { TEST_APP_URL, TEST_PLATFORM_URL, TEST_OWNER_URL } = process.env;
const skip = TEST_APP_URL && TEST_PLATFORM_URL && TEST_OWNER_URL ? false : "set TEST_APP_URL, TEST_PLATFORM_URL and TEST_OWNER_URL";
const run = randomBytes(4).toString("hex");
const tables = ["dp_notice_versions", "dp_acknowledgements", "dpia_reviews", "dp_requests", "dp_breaches"];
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
    o.person = (await c.query("insert into people (organisation_id, email, display_name, role) values ($1, $2, 'Test Person', 'administrator') returning id", [id, `p@${slug}.example`])).rows[0].id;
    await c.query("insert into dp_notice_versions (version, title, summary, body_markdown, dpia_version, published_by) values ('2027.2', 'Notice', 'Summary text', '## Heading\n\nSome notice text here', '2027.1', $1)", [o.person]);
    await c.query("insert into dp_acknowledgements (subject_type, subject_id, role, notice_version, dpia_version) values ('person', $1, 'administrator', '2027.2', '2027.1')", [o.person]);
    await c.query("insert into dpia_reviews (dpia_version, status, reviewed_by, next_review_due) values ('2027.1', 'draft', $1, current_date + 300)", [o.person]);
    o.request = (await c.query("insert into dp_requests (ref, kind, requester_name, requester_email, subject_person_id, due_at, owner_id) values ($1, 'sar', 'Jo Bloggs', 'jo@example.com', $2, now() + interval '30 days', $2) returning id", [`DSR-${slug}`, o.person])).rows[0].id;
    o.breach = (await c.query("insert into dp_breaches (ref, discovered_at, severity, summary, owner_id) values ($1, now(), 'high', 'Laptop lost on a train', $2) returning id, ico_deadline_at, discovered_at", [`BRX-${slug}`, o.person])).rows[0];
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
  a = await make(`da${run}`); b = await make(`db${run}`);
});
test.after(async () => { if (!skip) await Promise.all([app, platform, owner].map((p) => p?.end())); });

test("every data protection table forces row level security", { skip }, async () => {
  const r = (await owner.query("select relname, relrowsecurity, relforcerowsecurity from pg_class where relname = any($1)", [[...tables, "platform_dp_acknowledgements"]])).rows;
  assert.equal(r.length, tables.length + 1);
  for (const t of r) assert.ok(t.relrowsecurity && t.relforcerowsecurity, t.relname);
});

test("each company sees only its own rows, and nothing without a company set", { skip }, async () => {
  for (const t of tables) { const rows = await as(a, async (c) => (await c.query(`select organisation_id from ${t}`)).rows); assert.equal(rows.length, 1, t); assert.equal(rows[0].organisation_id, a.id, t); }
  const c = await app.connect();
  try { for (const t of tables) assert.equal((await c.query(`select 1 from ${t}`)).rowCount, 0, t); } finally { c.release(); }
});

test("nothing can be written into another company, and updates across companies touch nothing", { skip }, async () => {
  await as(a, (c) => assert.rejects(c.query("insert into dp_breaches (organisation_id, ref, discovered_at, severity, summary) values ($1, 'X', now(), 'low', 'Planted breach')", [b.id]), /row-level security/));
  await as(a, (c) => assert.rejects(c.query("insert into dp_acknowledgements (organisation_id, subject_type, subject_id, role, notice_version, dpia_version) values ($1, 'person', $2, 'officer', '2027.1', '2027.1')", [b.id, b.person]), /row-level security/));
  await as(a, async (c) => assert.equal((await c.query("update dp_requests set status = 'closed' where id = $1", [b.request])).rowCount, 0));
});

test("links to another company's people are refused", { skip }, async () => {
  await as(a, (c) => assert.rejects(c.query("insert into dp_requests (ref, kind, requester_name, requester_email, subject_person_id, due_at) values ('DSR-X', 'sar', 'Jo Bloggs', 'jo@example.com', $1, now())", [b.person]), (e) => e.code === "23503"));
  await as(a, (c) => assert.rejects(c.query("update dp_breaches set owner_id = $1 where id = $2", [b.person, a.breach.id]), (e) => e.code === "23503"));
});

test("acknowledgements and published notices cannot be changed or removed by the application", { skip }, async () => {
  await as(a, (c) => assert.rejects(c.query("update dp_acknowledgements set notice_version = '1999.1'"), /permission denied/));
  await as(a, (c) => assert.rejects(c.query("delete from dp_acknowledgements"), /permission denied/));
  await as(a, (c) => assert.rejects(c.query("update dp_notice_versions set body_markdown = 'Rewritten history'"), /permission denied/));
  await as(a, (c) => assert.rejects(c.query("delete from dp_breaches"), /permission denied/));
  await as(a, async (c) => { await c.query("insert into dp_acknowledgements (subject_type, subject_id, role, notice_version, dpia_version) values ('person', $1, 'administrator', '2027.2', '2027.1') on conflict do nothing", [a.person]); assert.equal((await c.query("select count(*)::int as n from dp_acknowledgements")).rows[0].n, 1, "acknowledging twice keeps one row"); });
});

test("the ICO deadline is always 72 hours after discovery, and a closed unreported breach must say why", { skip }, async () => {
  assert.equal(+a.breach.ico_deadline_at - +a.breach.discovered_at, 72 * 3_600_000);
  await as(a, (c) => assert.rejects(c.query("update dp_breaches set status = 'closed' where id = $1", [a.breach.id]), { code: "23514" }));
  await as(a, async (c) => { await c.query("update dp_breaches set discovered_at = discovered_at - interval '1 day' where id = $1", [a.breach.id]); const r = (await c.query("select discovered_at, ico_deadline_at from dp_breaches where id = $1", [a.breach.id])).rows[0]; assert.equal(+r.ico_deadline_at - +r.discovered_at, 72 * 3_600_000); });
});

test("the application cannot read platform administrators' acknowledgements", { skip }, async () => {
  const c = await app.connect();
  try { await assert.rejects(c.query("select * from platform_dp_acknowledgements"), /permission denied/); } finally { c.release(); }
  await platform.query("insert into platform_dp_acknowledgements (admin_email, notice_version, dpia_version) values ($1, '2027.1', '2027.1')", [`${randomUUID()}@vardren.example`]);
});

test("deleting an organisation removes all of its data protection records and leaves the other company's", { skip }, async () => {
  await platform.query("update organisations set status = 'suspended' where id = $1", [a.id]);
  await platform.query("select delete_organisation($1, $2)", [a.id, `da${run}`]);
  assert.ok(Object.values(await counts(a.id)).every((n) => n === 0));
  assert.ok(Object.values(await counts(b.id)).every((n) => n === 1));
});
