import test from "node:test";
import assert from "node:assert/strict";
import { nightHours, weekHours, workingTimeConflicts } from "../src/domain/working-time.ts";
const H = 3_600_000, at = (day, hour) => new Date(Date.UTC(2026, 0, 5) + day * 24 * H + hour * H);
const shift = (day, hour, length) => ({ start: at(day, hour), end: at(day, hour + length), breakMinutes: 0 });
/** `weeks` weeks of the same pattern, then one more shift at the end. */
const run = (weeks, days, hour, length, facts = {}) => { const all = []; for (let w = 0; w < weeks; w += 1) for (let d = 0; d < days; d += 1) all.push(shift(w * 7 + d, hour, length)); const last = all.pop(); return workingTimeConflicts(last, all, { permanentPresence: false, optedOut: false, leaveDays: 0, ...facts }); };
const rules = (list) => list.map((c) => `${c.rule}${c.blocking ? "!" : ""}`);

test("48 hours a week is fine, and 60 is blocked without an opt-out", () => {
  assert.deepEqual(rules(run(18, 4, 8, 12)), []);
  assert.deepEqual(rules(run(18, 5, 8, 12)), ["average-hours!"]);
  assert.deepEqual(rules(run(18, 5, 8, 12, { optedOut: true })), []);
});
test("a new starter is warned about, not blocked", () => assert.deepEqual(rules(run(3, 5, 8, 12)), ["average-hours"]));
test("an opt-out does not cover night work, unless the post needs a permanent presence", () => {
  assert.deepEqual(rules(run(18, 5, 19, 12, { optedOut: true })), ["average-hours!"]);
  assert.deepEqual(rules(run(27, 5, 19, 12, { optedOut: true, permanentPresence: true })), []);
});
test("leave does not hide long weeks", () => {
  const all = []; for (let w = 0; w < 18; w += 1) if (w < 5 || w > 8) for (let d = 0; d < 5; d += 1) all.push(shift(w * 7 + d, 8, 12)); const last = all.pop();
  assert.deepEqual(rules(workingTimeConflicts(last, all, { permanentPresence: false, optedOut: false, leaveDays: 0 })), []);
  assert.deepEqual(rules(workingTimeConflicts(last, all, { permanentPresence: false, optedOut: false, leaveDays: 28 })), ["average-hours!"]);
});
test("two weeks without a day off warns", () => assert.ok(rules(run(2, 7, 9, 6)).includes("weekly-rest")));
test("night hours are counted between 23:00 and 06:00", () => { assert.equal(nightHours(shift(0, 19, 12)), 7); assert.equal(nightHours(shift(0, 8, 12)), 0); assert.equal(nightHours(shift(0, 2, 8)), 4); });
test("weekly hours use the Monday-to-Sunday week", () => assert.equal(weekHours([shift(-1, 8, 10), shift(0, 8, 10), shift(6, 8, 5), shift(7, 8, 9)], at(0, 0)), 15));
test("4 on, 4 off of 12-hour shifts is lawful, so building it raises no weekly-hours warning on any shift", () => {
  const all = []; for (let d = 0; d < 56; d += 1) if (d % 8 < 4) all.push(shift(d, 7, 12));
  for (const s of all) assert.ok(!rules(workingTimeConflicts(s, all.filter((x) => x !== s), { permanentPresence: false, optedOut: false, leaveDays: 0 })).some((r) => r.startsWith("average")), String(s.start));
  // Six long days every week still warns from the start.
  const six = []; for (let d = 0; d < 28; d += 1) if (d % 7 < 6) six.push(shift(d, 7, 12)); assert.ok(rules(workingTimeConflicts(six[0], six.slice(1), { permanentPresence: false, optedOut: false, leaveDays: 0 })).includes("average-hours"));
});
