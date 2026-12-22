import test from "node:test";
import assert from "node:assert/strict";
import { nextDueAt, isOverdue, minutesUntilDue, urgencyRank } from "../src/domain/lone-worker.ts";

const at = (iso) => new Date(iso);

test("a check-in is due after the chosen interval", () => {
  assert.equal(nextDueAt(at("2026-12-22T10:00:00Z"), 30).toISOString(), "2026-12-22T10:30:00.000Z");
});

test("intervals outside 5 to 720 minutes are refused", () => {
  assert.throws(() => nextDueAt(at("2026-12-22T10:00:00Z"), 4), RangeError);
  assert.throws(() => nextDueAt(at("2026-12-22T10:00:00Z"), 721), RangeError);
  assert.throws(() => nextDueAt(at("2026-12-22T10:00:00Z"), 15.5), RangeError);
});

test("overdue starts strictly after the due time", () => {
  const due = at("2026-12-22T10:30:00Z");
  assert.equal(isOverdue(due, at("2026-12-22T10:30:00Z")), false);
  assert.equal(isOverdue(due, at("2026-12-22T10:30:01Z")), true);
  assert.equal(minutesUntilDue(due, at("2026-12-22T10:20:00Z")), 10);
  assert.equal(minutesUntilDue(due, at("2026-12-22T10:35:00Z")), -5);
});

test("overdue records rank ahead of anything still due", () => {
  const now = at("2026-12-22T10:35:00Z");
  const overdue = urgencyRank(at("2026-12-22T10:30:00Z"), now);
  const soon = urgencyRank(at("2026-12-22T10:40:00Z"), now);
  const none = urgencyRank(null, now);
  assert.ok(overdue < soon && soon < none);
});
