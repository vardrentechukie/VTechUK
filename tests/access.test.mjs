import test from "node:test";
import assert from "node:assert/strict";
import { can, readScope } from "../src/domain/access.ts";

test("officers can report and read, but not review or amend", () => {
  assert.equal(can("officer", "record.create"), true);
  assert.equal(can("officer", "record.read"), true);
  assert.equal(can("officer", "record.review"), false);
  assert.equal(can("officer", "record.amend"), false);
  assert.equal(can("officer", "job.sweep"), false);
});

test("only administrators manage the organisation", () => {
  for (const role of ["officer", "supervisor", "controller"]) assert.equal(can(role, "admin.manage"), false, role);
  assert.equal(can("administrator", "admin.manage"), true);
});

test("read scope follows the role", () => {
  const person = "p-1";
  assert.deepEqual(readScope({ role: "officer", personId: person, siteIds: ["s-1"] }), { kind: "own", personId: person });
  assert.deepEqual(readScope({ role: "supervisor", personId: person, siteIds: ["s-1"] }), { kind: "sites", siteIds: ["s-1"] });
  assert.deepEqual(readScope({ role: "administrator", personId: person, siteIds: [] }), { kind: "all" });
});
