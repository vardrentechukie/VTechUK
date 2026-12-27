import { test } from "node:test";
import assert from "node:assert/strict";
import { routeHost } from "../src/domain/tenant-host.ts";

const root = "vardren.co.uk";
test("company address is handed on for lookup", () => {
  assert.deepEqual(routeHost("Harbour.Vardren.co.uk:443", root, false), { action: "tenant", hostname: "harbour.vardren.co.uk" });
});
test("platform names and local addresses carry on unchanged", () => {
  for (const h of ["app.vardren.co.uk", "platform.vardren.co.uk", "vardren.co.uk", "www.vardren.co.uk", "localhost:3000", "127.0.0.1:3000", "vtechuk-6qfmb257ua-nw.a.run.app"])
    assert.deepEqual(routeHost(h, root, false), { action: "pass" }, h);
});
test("nested or malformed names under the root are refused", () => {
  for (const h of ["a.b.vardren.co.uk", "bad--name.vardren.co.uk", "-x.vardren.co.uk", "xn--80ak6aa92e.vardren.co.uk"])
    assert.deepEqual(routeHost(h, root, false), { action: "reject" }, h);
});
test("customer domains only when switched on", () => {
  assert.deepEqual(routeHost("portal.eastgate.example", root, false), { action: "pass" });
  assert.deepEqual(routeHost("portal.eastgate.example", root, true), { action: "tenant", hostname: "portal.eastgate.example" });
});
test("missing host passes so health checks still work", () => {
  assert.deepEqual(routeHost(null, root, false), { action: "pass" });
});
