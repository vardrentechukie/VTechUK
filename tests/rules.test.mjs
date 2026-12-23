import test from "node:test";
import assert from "node:assert/strict";
import { capabilitiesFor } from "../src/domain/access.ts";
import { movesFor } from "../src/domain/lifecycle.ts";
import { acceptedTime, createRecordInput } from "../src/domain/record-input.ts";
import { dataSchema, daysUntil, kindDef, registerKinds } from "../src/domain/register-kinds.ts";
import { fromLondon, localParts } from "../src/domain/time.ts";
import { toCsv } from "../src/domain/csv-out.ts";

test("medical and intelligence are never part of a role, and unknown grants are ignored", () => {
  for (const role of ["officer", "supervisor", "controller", "administrator"]) for (const c of ["medical.read", "intel.use"]) assert.equal(capabilitiesFor(role, []).has(c), false, `${role} ${c}`);
  assert.equal(capabilitiesFor("officer", ["medical.read"]).has("medical.read"), true);
  assert.equal(capabilitiesFor("officer", ["admin.manage"]).has("admin.manage"), false);
});
test("nobody reviews their own record, whatever their role", () => {
  const to = (from, actor) => movesFor(from, actor).map((m) => m.to);
  assert.deepEqual(to("pending", { isAuthor: true, canReview: true, canControl: true }), []);
  assert.deepEqual(to("pending", { isAuthor: false, canReview: true, canControl: false }), ["approved", "rejected"]);
  assert.deepEqual(to("locked", { isAuthor: true, canReview: false, canControl: true }), []);
  assert.deepEqual(to("overdue", { isAuthor: false, canReview: false, canControl: true }), ["resolved"]);
});
test("device times cannot be in the future or far in the past", () => {
  const now = new Date("2026-12-23T12:00:00Z");
  assert.equal(acceptedTime("2027-01-01T00:00:00Z", now).toISOString(), now.toISOString());
  assert.equal(acceptedTime("2026-12-23T11:30:00Z", now).toISOString(), "2026-12-23T11:30:00.000Z");
  assert.equal(acceptedTime("2020-01-01T00:00:00Z", now).toISOString(), "2026-12-20T12:00:00.000Z");
});
test("a lone-worker check needs an interval", () => {
  const base = { id: "6f1c2c1e-3b1a-4c1e-9a5a-1f2b3c4d5e6f", type: "lone_worker_check", title: "Rounds" };
  assert.equal(createRecordInput.safeParse(base).success, false);
  assert.equal(createRecordInput.safeParse({ ...base, checkInMinutes: "30" }).success, true);
});
test("every register has a valid definition", () => {
  assert.equal(new Set(registerKinds.map((k) => k.id)).size, registerKinds.length);
  assert.equal(new Set(registerKinds.map((k) => k.prefix)).size, registerKinds.length);
  for (const k of registerKinds) { const ids = k.statuses.map((s) => s.id); assert.ok(k.fields.some((f) => f.key === k.titleFrom && f.required), k.id); for (const m of k.moves) for (const s of [...m.from, m.to]) assert.ok(ids.includes(s), `${k.id} ${s}`); }
  const s = dataSchema(kindDef("expense"));
  assert.equal(s.safeParse({ label: "Taxi", amount: "12.505", onDate: "2026-12-01" }).success, false);
  assert.deepEqual(s.parse({ label: "Taxi", amount: "12.50", onDate: "2026-12-01", extra: 1 }), { label: "Taxi", amount: "12.50", onDate: "2026-12-01" });
});
test("London times are right on both sides of the clock change", () => {
  assert.equal(fromLondon("2026-07-01", "09:00").toISOString(), "2026-07-01T08:00:00.000Z");
  assert.equal(fromLondon("2026-12-01", "09:00").toISOString(), "2026-12-01T09:00:00.000Z");
  assert.deepEqual(localParts(new Date("2026-06-30T23:30:00Z")), { date: "2026-07-01", time: "00:30" });
  assert.equal(daysUntil("2026-12-24", new Date("2026-12-23T23:30:00Z")), 1);
});
test("spreadsheet cells can never run as formulas", () => {
  assert.equal(toCsv(["a"], [["=HYPERLINK(1)"], ["-5"], ['say "hi"'], ["+44"]]), '\uFEFFa\r\n\'=HYPERLINK(1)\r\n-5\r\n"say ""hi"""\r\n\'+44\r\n');
});
