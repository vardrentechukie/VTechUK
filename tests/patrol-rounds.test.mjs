import test from "node:test";
import assert from "node:assert/strict";
import { current, roundOf, windows } from "../src/domain/patrol-rounds.ts";

const hm = (d) => d.toISOString().slice(11, 16);
test("an overnight round every two hours gives four windows, in London time", () => {
  const r = roundOf({ every: "2 hours", from: "22:00", to: "06:00" });
  const w = windows(r, new Date("2027-01-10T12:00:00Z"), new Date("2027-01-11T12:00:00Z"));
  assert.deepEqual(w.map((x) => `${hm(x.start)}-${hm(x.end)}`), ["22:00-00:00", "00:00-02:00", "02:00-04:00", "04:00-06:00"]);
});
test("summer time: the round keeps its clock times", () => {
  const w = windows(roundOf({ every: "4 hours", from: "08:00", to: "16:00" }), new Date("2027-07-01T00:00:00Z"), new Date("2027-07-02T00:00:00Z"));
  assert.deepEqual(w.map((x) => hm(x.start)), ["07:00", "11:00"]);
});
test("only on the chosen days, and a last window shorter than the interval ends with the round", () => {
  const r = roundOf({ every: "3 hours", from: "09:00", to: "17:00", days: ["Saturday"] });
  const w = windows(r, new Date("2027-01-04T00:00:00Z"), new Date("2027-01-11T00:00:00Z"));
  assert.equal(w.length, 3); assert.equal(w[0].start.toISOString().slice(0, 10), "2027-01-09"); assert.equal(hm(w[2].end), "17:00");
});
test("the window running now, or the next one", () => {
  const r = roundOf({ every: "1 hour", from: "22:00", to: "02:00" });
  assert.equal(hm(current(r, new Date("2027-01-10T23:30:00Z")).start), "23:00"); assert.equal(current(r, new Date("2027-01-10T23:30:00Z")).running, true);
  const next = current(r, new Date("2027-01-10T12:00:00Z")); assert.equal(hm(next.start), "22:00"); assert.equal(next.running, false);
});
