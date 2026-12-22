import test from "node:test";
import assert from "node:assert/strict";
import { createRecordInput, amendRecordInput } from "../src/domain/record-input.ts";

const site = "6f1c2c1e-3b1a-4c1e-9a5a-1f2b3c4d5e6f";

test("an incident needs a title and nothing else", () => {
  const parsed = createRecordInput.parse({ type: "incident", siteId: site, title: "Gate forced" });
  assert.equal(parsed.body, "");
});

test("a lone-worker check must state its interval", () => {
  assert.equal(createRecordInput.safeParse({ type: "lone_worker_check", siteId: site, title: "Plant check" }).success, false);
  assert.equal(createRecordInput.safeParse({ type: "lone_worker_check", siteId: site, title: "Plant check", checkInMinutes: 60 }).success, true);
});

test("an amendment must say why", () => {
  assert.equal(amendRecordInput.safeParse({ title: "Gate forced", body: "x", reason: "typo" }).success, false);
  assert.equal(amendRecordInput.safeParse({ title: "Gate forced", body: "x", reason: "Corrected time of entry" }).success, true);
});

test("unknown record types are refused", () => {
  assert.equal(createRecordInput.safeParse({ type: "shift", siteId: null, title: "Shift" }).success, false);
});
