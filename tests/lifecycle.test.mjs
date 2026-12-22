import test from "node:test";
import assert from "node:assert/strict";
import { allowedTransition, isFinal } from "../src/domain/lifecycle.ts";

test("an author submits a draft, and a reviewer approves it", () => {
  assert.equal(allowedTransition("draft", "pending", "author"), true);
  assert.equal(allowedTransition("pending", "approved", "reviewer"), true);
});

test("authors cannot approve their own submission", () => {
  assert.equal(allowedTransition("pending", "approved", "author"), false);
});

test("the system raises overdue, and nobody else can", () => {
  assert.equal(allowedTransition("active", "overdue", "system"), true);
  assert.equal(allowedTransition("active", "overdue", "author"), false);
});

test("locked records cannot be moved back to draft", () => {
  assert.equal(allowedTransition("locked", "draft", "author"), false);
  assert.equal(allowedTransition("locked", "pending", "reviewer"), false);
  assert.equal(isFinal("locked"), true);
  assert.equal(isFinal("pending"), false);
});
