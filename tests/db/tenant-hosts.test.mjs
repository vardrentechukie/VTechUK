// Hostname routing against a migrated, seeded, disposable database: the rows, the policies and the resolver together.
// Needs TEST_APP_URL (vardren_app), TEST_PLATFORM_URL and TEST_OWNER_URL, as the other database tests do.
import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
const { TEST_APP_URL, TEST_PLATFORM_URL, TEST_OWNER_URL } = process.env;
const skip = TEST_APP_URL && TEST_PLATFORM_URL && TEST_OWNER_URL ? false : "set TEST_APP_URL, TEST_PLATFORM_URL and TEST_OWNER_URL";
if (!skip) await import("./loader.mjs");
import { randomBytes } from "node:crypto";
const run = randomBytes(4).toString("hex"); // Each run uses fresh companies and hostnames, so no cleanup is needed (domains are never deleted).
const hosts = { platform: `h${run}.vardren.co.uk`, custom: `portal${run}.customer.example`, pending: `pending${run}.customer.example`, old: `old${run}.customer.example`, disabled: `disabled${run}.customer.example` };
let app, platform, owner, a, b, resolve;
test.before(async () => {
  if (skip) return;
  process.env.DATABASE_URL = TEST_APP_URL;
  app = new pg.Pool({ connectionString: TEST_APP_URL }); platform = new pg.Pool({ connectionString: TEST_PLATFORM_URL }); owner = new pg.Pool({ connectionString: TEST_OWNER_URL });
  a = (await platform.query("insert into organisations (slug, legal_name) values ($1, 'Test A') returning id", [`ta${run}`])).rows[0].id;
  b = (await platform.query("insert into organisations (slug, legal_name) values ($1, 'Test B') returning id", [`tb${run}`])).rows[0].id;
  const add = (org, host, type, status, primary, verified = true) => platform.query("insert into tenant_domains (organisation_id, hostname, normalized_hostname, domain_type, status, is_primary, verified_at, verification_method) values ($1, $2, $2, $3, $4, $5, $6, $7)", [org, host, type, status, primary, verified ? new Date() : null, verified ? (type === "platform_subdomain" ? "platform" : "dns_txt") : null]);
  await add(a, hosts.platform, "platform_subdomain", "active", true);
  await add(a, hosts.custom, "customer_custom_domain", "active", false);
  await add(a, hosts.pending, "customer_custom_domain", "pending", false, false);
  await add(a, hosts.old, "customer_custom_domain", "active", false);
  await add(a, hosts.disabled, "customer_custom_domain", "disabled", false);
  ({ resolveTenantFromHost: resolve } = await import("../../src/server/tenant/resolve-tenant.ts"));
});
test.after(async () => {
  if (skip) return;
  await Promise.all([app, platform, owner].map((p) => p?.end()));
});

test("a verified platform subdomain resolves to its company, whatever the case or trailing dot", { skip }, async () => {
  const r = await resolve(hosts.platform.toUpperCase() + ".:443");
  assert.equal(r.kind, "tenant"); assert.equal(r.organisationId, a); assert.equal(r.slug, `ta${run}`); assert.equal(r.custom, false);
});
test("an unknown but well-formed subdomain is not found, and never falls back to another company", { skip }, async () => {
  assert.deepEqual(await resolve("nobody.vardren.co.uk"), { kind: "unknown", reason: "not_found" });
});
test("reserved, malformed and nested hosts never reach the database", { skip }, async () => {
  assert.deepEqual(await resolve("console.vardren.co.uk"), { kind: "unknown", reason: "reserved" });
  assert.deepEqual(await resolve("a.b.vardren.co.uk"), { kind: "unknown", reason: "invalid" });
  assert.deepEqual(await resolve("192.0.2.1"), { kind: "unknown", reason: "invalid" });
  assert.deepEqual(await resolve("hаrbour.vardren.co.uk"), { kind: "unknown", reason: "invalid" });
});
test("the platform root and www are routed, not treated as a company", { skip }, async () => {
  assert.deepEqual(await resolve("vardren.co.uk"), { kind: "platform" });
  assert.deepEqual(await resolve("www.vardren.co.uk"), { kind: "www" });
});
test("a customer domain resolves only when active, and never to another company", { skip }, async () => {
  const r = await resolve(hosts.custom);
  assert.equal(r.kind, "tenant"); assert.equal(r.organisationId, a); assert.equal(r.custom, true);
  assert.deepEqual(await resolve(hosts.pending), { kind: "unknown", reason: "not_active" }, "not verified yet");
  assert.deepEqual(await resolve(hosts.disabled), { kind: "unknown", reason: "not_active" });
});
test("an old domain that is not primary redirects to the primary address", { skip }, async () => {
  const r = await resolve(hosts.old);
  assert.equal(r.kind, "tenant"); assert.equal(r.redirectTo, hosts.platform);
});
test("a company's rows are invisible to another company's session", { skip }, async () => {
  const c = await app.connect();
  try {
    await c.query("begin");
    await c.query("select set_config('app.org_id', $1, true)", [b]);
    const { rows } = await c.query("select normalized_hostname from tenant_domains where normalized_hostname = any($1)", [Object.values(hosts)]);
    assert.deepEqual(rows, [], "company B can see none of company A's domains");
    await c.query("rollback");
  } finally { c.release(); }
});
test("the application cannot list every domain, even with no company set", { skip }, async () => {
  const { rows } = await app.query("select normalized_hostname from tenant_domains");
  assert.equal(rows.filter((r) => Object.values(hosts).includes(r.normalized_hostname)).length, 0);
});
test("the database refuses an unverified active domain, a second primary, a duplicate and a platform name as a customer domain", { skip }, async () => {
  const insert = (org, host, type, status, extra = "") => platform.query(`insert into tenant_domains (organisation_id, hostname, normalized_hostname, domain_type, status${extra ? ", " + extra.split("=")[0] : ""}) values ($1, $2, $2, $3, $4${extra ? ", " + extra.split("=")[1] : ""})`, [org, host, type, status]);
  await assert.rejects(insert(a, `bad${run}.customer.example`, "customer_custom_domain", "active"), /verified_before_active/);
  await assert.rejects(platform.query("insert into tenant_domains (organisation_id, hostname, normalized_hostname, domain_type, status, is_primary, verified_at) values ($1, $2, $2, 'platform_subdomain', 'active', true, now())", [a, `second${run}.vardren.co.uk`]), /tenant_domains_one_primary/);
  await assert.rejects(insert(b, hosts.custom, "customer_custom_domain", "pending"), /tenant_domains_hostname/);
  await assert.rejects(platform.query("insert into tenant_domains (organisation_id, hostname, normalized_hostname, domain_type, status, verified_at) values ($1, $2, $2, 'customer_custom_domain', 'active', now())", [b, `x${run}.vardren.co.uk`]), /custom_not_platform/);
  await assert.rejects(insert(b, "xn--hrbour-9ta.example", "customer_custom_domain", "pending"), /normalized_form/);
});
