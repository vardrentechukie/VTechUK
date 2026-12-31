import assert from "node:assert/strict";
import { test } from "node:test";
import { quietWindowEnd } from "../src/domain/time.ts";

const at = (iso) => new Date(iso);
test("quiet hours that run past midnight hold until the morning", () => {
  assert.equal(quietWindowEnd(at("2027-01-10T23:30:00Z"), "22:00", "07:00")?.toISOString(), "2027-01-11T07:00:00.000Z");
  assert.equal(quietWindowEnd(at("2027-01-11T05:00:00Z"), "22:00", "07:00")?.toISOString(), "2027-01-11T07:00:00.000Z");
  assert.equal(quietWindowEnd(at("2027-01-11T12:00:00Z"), "22:00", "07:00"), null);
});
test("daytime quiet hours, British Summer Time, and none set", () => {
  assert.equal(quietWindowEnd(at("2027-07-01T12:30:00Z"), "13:00", "15:00")?.toISOString(), "2027-07-01T14:00:00.000Z");
  assert.equal(quietWindowEnd(at("2027-07-01T15:00:00Z"), "13:00", "15:00"), null);
  assert.equal(quietWindowEnd(at("2027-07-01T15:00:00Z"), null, null), null);
  assert.equal(quietWindowEnd(at("2027-07-01T15:00:00Z"), "09:00", "09:00"), null);
});
