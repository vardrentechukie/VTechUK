import test from "node:test";
import assert from "node:assert/strict";
import { classifyHost, normalizeHost, validSlug } from "../src/domain/tenant-host.ts";

const root = "vardren.co.uk";

test("normalises case, trailing dot and port", () => {
  assert.equal(normalizeHost("Harbour.Vardren.CO.UK."), "harbour.vardren.co.uk");
  assert.equal(normalizeHost("harbour.vardren.co.uk:8443"), "harbour.vardren.co.uk");
  assert.equal(normalizeHost("  harbour.vardren.co.uk  "), "harbour.vardren.co.uk");
});
test("refuses malformed hosts, IP addresses, userinfo and paths", () => {
  for (const bad of ["", null, undefined, "a b.vardren.co.uk", "harbour.vardren.co.uk/login", "user@harbour.vardren.co.uk", "harbour..vardren.co.uk", "-harbour.vardren.co.uk", "harbour-.vardren.co.uk", "192.0.2.1", "192.0.2.1:443", "[2001:db8::1]", "singlelabel", "harbour.vardren.co.uk/", "http://harbour.vardren.co.uk"]) {
    assert.equal(normalizeHost(bad), null, String(bad));
  }
});
test("refuses internationalised and look-alike names", () => {
  assert.equal(normalizeHost("hаrbour.vardren.co.uk"), null, "Cyrillic a");
  assert.equal(normalizeHost("xn--hrbour-9ta.vardren.co.uk"), null, "punycode");
  assert.equal(normalizeHost("harbour.vardren.co.u1"), null, "digit in TLD");
  assert.equal(normalizeHost("harbour.vard\u200Bren.co.uk"), null, "zero-width space");
});
test("classifies platform, www, reserved and tenant subdomains", () => {
  assert.deepEqual(classifyHost("vardren.co.uk", root), { kind: "platform" });
  assert.deepEqual(classifyHost("WWW.vardren.co.uk.", root), { kind: "www" });
  assert.deepEqual(classifyHost("harbour.vardren.co.uk", root), { kind: "platform_subdomain", slug: "harbour", hostname: "harbour.vardren.co.uk" });
  assert.deepEqual(classifyHost("console.vardren.co.uk", root), { kind: "reserved", label: "console" });
  assert.deepEqual(classifyHost("status.vardren.co.uk", root), { kind: "reserved", label: "status" });
  assert.deepEqual(classifyHost("a.b.vardren.co.uk", root), { kind: "invalid" }, "nested under the platform root");
  assert.deepEqual(classifyHost("-x.vardren.co.uk", root), { kind: "invalid" });
});
test("a customer's own domain is classified as custom, never as a platform name", () => {
  assert.deepEqual(classifyHost("portal.customer.com", root), { kind: "custom", hostname: "portal.customer.com" });
  assert.deepEqual(classifyHost("vardren.co.uk.evil.example", root), { kind: "custom", hostname: "vardren.co.uk.evil.example" });
  assert.deepEqual(classifyHost("evilvardren.co.uk", root), { kind: "custom", hostname: "evilvardren.co.uk" });
});
test("garbage in the Host header is invalid", () => {
  assert.deepEqual(classifyHost("localhost:3000 ", root), { kind: "invalid" }, "a bare single label is not a tenant");
  assert.deepEqual(classifyHost("", root), { kind: "invalid" });
  assert.deepEqual(classifyHost(null, root), { kind: "invalid" });
});
test("company slugs are checked before a workspace is created", () => {
  assert.equal(validSlug("harbour"), true);
  assert.equal(validSlug("north-field-2"), true);
  assert.equal(validSlug("ab"), false, "too short");
  assert.equal(validSlug("-harbour"), false);
  assert.equal(validSlug("harbour-"), false);
  assert.equal(validSlug("har--bour"), false);
  assert.equal(validSlug("console"), false, "reserved");
  assert.equal(validSlug("vardren"), false, "reserved");
  assert.equal(validSlug("x".repeat(40)), true, "longest allowed");
  assert.equal(validSlug("x".repeat(41)), false, "too long");
});
