import test from "node:test";
import assert from "node:assert/strict";
import { attendanceIssues, coverTotals, coverage, generate, guessKind, isDate, onOff, paidMinutes, rotation, slotOn, span, weekly, wholeWeeks } from "../src/domain/roster.ts";
import { judge } from "../src/domain/shift-eligibility.ts";
const day = { start: "07:00", end: "19:00", breakMinutes: 30, kind: "day" }, night = { start: "19:00", end: "07:00", breakMinutes: 30, kind: "night" };
const dates = (list) => list.map((x) => x.date);

test("4 on, 4 off", () => assert.deepEqual(dates(generate(onOff(4, 4, day), "2026-03-02", "2026-03-02", "2026-03-14")), ["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05", "2026-03-10", "2026-03-11", "2026-03-12", "2026-03-13"]));
test("2 on, 2 off and 7 on, 7 off", () => {
  assert.deepEqual(dates(generate(onOff(2, 2, day), "2026-03-02", "2026-03-02", "2026-03-07")), ["2026-03-02", "2026-03-03", "2026-03-06", "2026-03-07"]);
  assert.equal(generate(onOff(7, 7, day), "2026-03-02", "2026-03-02", "2026-03-29").length, 14);
});
test("the cycle runs backwards from its anchor as well as forwards", () => {
  // Anchored on the 10th, so the four before it are days off and the four before those are worked.
  assert.deepEqual(dates(generate(onOff(4, 4, day), "2026-03-10", "2026-03-01", "2026-03-10")), ["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05", "2026-03-10"]);
  assert.equal(slotOn(onOff(4, 4, day), "2030-01-01", "2020-01-01") !== null, ((Date.parse("2020-01-01") - Date.parse("2030-01-01")) / 86_400_000 % 8 + 8) % 8 < 4);
});
test("two teams on one pattern never work the same day", () => { const a = dates(generate(onOff(4, 4, day), "2026-03-02", "2026-03-02", "2026-04-30")), b = dates(generate(onOff(4, 4, day), "2026-03-02", "2026-03-02", "2026-04-30", 4)); assert.equal(a.filter((d) => b.includes(d)).length, 0); assert.equal(a.length + b.length, 60); });
test("both ends of the range are included, and one day is a range", () => { assert.deepEqual(dates(generate([day], "2026-01-01", "2026-05-31", "2026-05-31")), ["2026-05-31"]); assert.deepEqual(dates(generate([day], "2026-01-01", "2026-12-31", "2027-01-01")), ["2026-12-31", "2027-01-01"]); });
test("leap years", () => { assert.deepEqual(dates(generate([day], "2028-02-01", "2028-02-28", "2028-03-01")), ["2028-02-28", "2028-02-29", "2028-03-01"]); assert.deepEqual(dates(generate([day], "2027-02-01", "2027-02-28", "2027-03-01")), ["2027-02-28", "2027-03-01"]); assert.equal(isDate("2027-02-29"), false); assert.equal(isDate("2028-02-29"), true); });
test("ranges and patterns that make no sense are refused", () => { for (const bad of [() => generate([], "2026-01-01", "2026-01-01", "2026-01-02"), () => generate([day], "2026-01-01", "2026-01-02", "2026-01-01"), () => generate([day], "2026-01-01", "2026-01-01", "2027-01-02"), () => generate([day], "2026-02-30", "2026-01-01", "2026-01-02")]) assert.throws(bad, RangeError); });
test("day and night rotation", () => { const r = rotation([{ days: 2, slot: day }, { days: 2, slot: night }, { days: 4, slot: null }]); assert.deepEqual(generate(r, "2026-03-02", "2026-03-02", "2026-03-10").map((x) => x.slot.kind), ["day", "day", "night", "night", "day"]); });
test("weekdays only, and chosen weekdays", () => { assert.equal(generate(weekly([1, 2, 3, 4, 5], day), "2026-03-02", "2026-03-01", "2026-03-31").length, 22); assert.deepEqual(dates(generate(weekly([6, 7], day), "2026-03-02", "2026-03-01", "2026-03-08")), ["2026-03-01", "2026-03-07", "2026-03-08"]); });
test("a night ends the next morning, across a month and a year", () => { const s = span("2026-12-31", "19:00", "07:00"); assert.equal(s.end.toISOString(), "2027-01-01T07:00:00.000Z"); assert.equal(paidMinutes({ ...s, breakMinutes: 30 }), 690); });
test("London time: summer shifts are an hour earlier in UTC, and clock-change nights are 11 and 13 hours", () => {
  assert.equal(span("2026-07-01", "07:00", "19:00").start.toISOString(), "2026-07-01T06:00:00.000Z"); assert.equal(span("2026-01-05", "07:00", "19:00").start.toISOString(), "2026-01-05T07:00:00.000Z");
  assert.equal(paidMinutes({ ...span("2026-03-28", "19:00", "07:00"), breakMinutes: 0 }), 660); assert.equal(paidMinutes({ ...span("2026-10-24", "19:00", "07:00"), breakMinutes: 0 }), 780);
});
test("copying keeps the day of the week", () => { assert.equal(wholeWeeks("2026-02-01", "2026-03-01"), 28); assert.equal(wholeWeeks("2026-03-01", "2026-04-01"), 28); assert.equal(wholeWeeks("2026-03-02", "2026-03-09"), 7); });
test("kinds are guessed from the times", () => assert.deepEqual([["19:00", "07:00"], ["06:00", "14:00"], ["14:00", "22:00"], ["09:00", "17:00"]].map((x) => guessKind(...x)), ["night", "early", "late", "day"]));

const need = (x = {}) => ({ id: "r", siteId: "s", label: "", role: "", days: [1, 2, 3, 4, 5, 6, 7], from: "07:00", to: "19:00", headcount: 2, startsOn: "2026-01-01", endsOn: null, ...x }), on = (from, to, role = "", date = "2026-01-05") => ({ siteId: "s", role, ...span(date, from, to) });
test("coverage: gaps, surplus and exact cover", () => {
  const list = coverage([need()], [on("07:00", "19:00"), on("07:00", "13:00"), on("06:00", "10:00")], "2026-01-05", "2026-01-05");
  assert.deepEqual(list.map((s) => [s.start.toISOString().slice(11, 16), s.end.toISOString().slice(11, 16), s.short]), [["07:00", "10:00", -1], ["10:00", "13:00", 0], ["13:00", "19:00", 1]]);
  assert.deepEqual(coverTotals(list), { needed: 1440, short: 360, over: 180 });
});
test("coverage: a named role is only met by that role", () => { const [s] = coverage([need({ headcount: 1, role: "Team leader" }), need({ headcount: 1 })], [on("07:00", "19:00"), on("07:00", "19:00")], "2026-01-05", "2026-01-05"); assert.equal(s.short, 1); assert.deepEqual(s.roles, ["Team leader"]); assert.equal(coverage([need({ headcount: 1, role: "Team leader" }), need({ headcount: 1 })], [on("07:00", "19:00"), on("07:00", "19:00", "Team leader")], "2026-01-05", "2026-01-05")[0].short, 0); });
test("coverage: overnight needs reach into the next day, and end when they should", () => { const n = need({ from: "19:00", to: "07:00", headcount: 1, days: [1], endsOn: "2026-01-05" }); assert.equal(coverTotals(coverage([n], [], "2026-01-06", "2026-01-06")).short, 420); assert.equal(coverage([n], [], "2026-01-12", "2026-01-13").length, 0); });

const facts = (x = {}) => ({ name: "A", active: true, everySite: false, siteIds: ["s"], startsOn: null, endsOn: null, optedOut: false, others: [], items: [], ...x }), rules = { permanentPresence: true, people: true, compliance: true, minRestHours: 11, maxShiftHours: 13 }, site = { licenceType: "", inductionRequired: false };
const paper = (kind, title, x = {}) => ({ kind, title, status: "valid", data: {}, siteId: null, expires: null, ...x }), ok = [paper("licence", "SIA Security Guarding"), paper("right-to-work", "Original document")];
const held = (date, a, b, x = {}) => ({ id: date + a, siteId: "s", breakMinutes: 0, ...span(date, a, b), ...x });
const said = (c, f, s = site, r = rules) => judge({ siteId: "s", breakMinutes: 0, ...c }, facts({ items: ok, ...f }), s, r).map((x) => x.rule + (x.blocking ? "!" : ""));
const mon = span("2026-01-05", "07:00", "19:00");
test("a clear person has no conflicts", () => assert.deepEqual(said(mon, {}), []));
test("overlap and duplicates block, short rest warns, exact rest is fine", () => {
  assert.deepEqual(said(mon, { others: [held("2026-01-05", "18:00", "23:00")] }), ["overlap!"]);
  assert.deepEqual(said(mon, { others: [held("2026-01-05", "07:00", "19:00")] }), ["duplicate!"]);
  assert.deepEqual(said(mon, { others: [held("2026-01-04", "14:00", "22:00")] }), ["rest"]); assert.deepEqual(said(mon, { others: [held("2026-01-04", "08:00", "20:00")] }), []);
  assert.deepEqual(said({ ...mon, except: ["2026-01-0507:00"] }, { others: [held("2026-01-05", "07:00", "19:00")] }), []);
});
test("rest is counted in real hours when the clocks change", () => { // 20:00 to 07:00 is 10 hours on the night the clocks go forward.
  assert.deepEqual(said(span("2026-03-29", "07:00", "12:00"), { others: [held("2026-03-28", "12:00", "20:00")] }), ["rest"]); assert.deepEqual(said(span("2026-03-22", "07:00", "12:00"), { others: [held("2026-03-21", "12:00", "20:00")] }), []); });
test("long shifts warn", () => assert.deepEqual(said(span("2026-01-05", "06:00", "20:00"), {}), ["shift-length"]));
test("weekly hours: the average limit and a permitted-hours limit", () => {
  const five = []; for (let w = 0; w < 18; w += 1) for (let d = 0; d < 5; d += 1) five.push(held(new Date(Date.UTC(2025, 8, 1) + (w * 7 + d) * 86_400_000).toISOString().slice(0, 10), "07:00", "19:00"));
  assert.ok(said(span("2026-01-02", "07:00", "19:00"), { others: five.filter((o) => o.start < new Date("2026-01-02")) }, site, { ...rules, permanentPresence: false }).includes("average-hours!"));
  assert.deepEqual(said(mon, { items: [ok[0], paper("right-to-work", "x", { data: { weeklyLimit: 20 } })], others: [held("2026-01-07", "07:00", "19:00")] }), ["permitted-hours!"]);
});
test("leave, sickness, restrictions and employment dates block", () => {
  const leave = paper("leave", "Annual leave", { status: "approved", data: { startDate: "2026-01-05", endDate: "2026-01-06" } });
  assert.deepEqual(said(mon, { items: [...ok, leave] }), ["leave!"]); assert.deepEqual(said(mon, { items: [...ok, { ...leave, status: "submitted" }] }), []);
  // A night that ends on the first morning of leave.
  assert.deepEqual(said(span("2026-01-04", "19:00", "07:00"), { items: [...ok, leave] }), ["leave!"]);
  assert.deepEqual(said(mon, { items: [...ok, paper("absence", "Sickness", { status: "active", data: { absenceType: "Sickness", startDate: "2026-01-01" } })] }), ["sick!"]); assert.deepEqual(said(mon, { items: [...ok, paper("restriction", "Client", { status: "active", siteId: "s" })] }), ["restriction!"]);
  assert.deepEqual(said(mon, { startsOn: "2026-01-06" }), ["employment!"]); assert.deepEqual(said(mon, { endsOn: "2026-01-04" }), ["employment!"]); assert.deepEqual(said(mon, { startsOn: "2026-01-05", endsOn: "2026-01-05" }), []); assert.deepEqual(said(mon, { active: false }), ["inactive!"]);
});
test("site authorisation, licence and qualifications block", () => {
  assert.deepEqual(said(mon, { siteIds: [] }), ["site!"]); assert.deepEqual(said(mon, { siteIds: [], everySite: true }), []);
  assert.deepEqual(said(mon, { items: [paper("licence", "SIA Security Guarding", { expires: "2026-01-04" }), ok[1]] }), ["licence!"]); assert.deepEqual(said(mon, {}, { licenceType: "SIA CCTV", inductionRequired: true }), ["licence!", "induction"]);
  const q = { ...mon, qualifications: ["First aid at work"] }; assert.deepEqual(said(q, {}), ["qualification!"]); assert.deepEqual(said(q, { items: [...ok, paper("training", "First Aid at Work", { expires: "2026-01-05" })] }), []); assert.deepEqual(said(q, { items: [...ok, paper("training", "First aid at work", { status: "unchecked" })] }), ["qualification!"]);
});
test("modules that are switched off are not checked", () => assert.deepEqual(said(mon, { items: [] }, site, { ...rules, people: false, compliance: false }), []));

const shift = (x) => ({ status: "finished", starts_at: mon.start, ends_at: mon.end, started_at: mon.start, finished_at: mon.end, worked_minutes: 720, break_minutes: 0, ...x }), at = (h, m) => new Date(Date.UTC(2026, 0, 5, h, m)), later = at(23, 0), found = (x, now = later) => attendanceIssues(shift(x), now).map((i) => `${i.rule}:${i.minutes}`);
test("attendance: late, early, missing and extra time against the plan", () => {
  assert.deepEqual(found({}), []); assert.deepEqual(found({ started_at: at(7, 4) }), []); assert.deepEqual(found({ started_at: at(7, 20) }), ["late:20"]); assert.deepEqual(found({ finished_at: at(18, 0) }), ["early:60"]);
  assert.deepEqual(found({ finished_at: at(19, 45) }), ["over:45"]); assert.deepEqual(found({ finished_at: at(19, 45), status: "approved" }), []); assert.deepEqual(found({ status: "missed", started_at: null, finished_at: null }), ["no-start:720"]);
  assert.deepEqual(found({ status: "on", finished_at: null }), ["no-finish:240"]); assert.deepEqual(found({ status: "scheduled", started_at: null, finished_at: null }, at(7, 5)), []); assert.deepEqual(found({ status: "cancelled", started_at: null, finished_at: null }), []);
});
test("one day's leave in a 2 on, 2 off rota stops that day only, not the shifts around it", () => {
  const plan = generate(onOff(2, 2, day), "2026-01-05", "2026-01-05", "2026-01-18").map((g, i) => ({ id: String(i), siteId: "s", ...span(g.date, "07:00", "19:00"), breakMinutes: 30 })), items = [...ok, paper("leave", "Annual leave", { status: "approved", data: { startDate: "2026-01-09", endDate: "2026-01-09" } })];
  const stopped = plan.filter((s) => said({ start: s.start, end: s.end, breakMinutes: 30 }, { items, others: plan.filter((x) => x !== s) }).length); assert.deepEqual(stopped.map((s) => s.start.toISOString().slice(0, 10)), ["2026-01-09"]);
});
