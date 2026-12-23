import test from "node:test";
import assert from "node:assert/strict";
import { bankHolidays } from "../src/domain/bank-holidays.ts";
import { premiumMinutes } from "../src/domain/premiums.ts";
import { holidayHours, wageRatesOn } from "../src/domain/minimum-wage.ts";
import { historyGaps, historyStarts } from "../src/domain/screening.ts";
import { metresBetween, questionsOf, readTag, tagText } from "../src/domain/patrol.ts";
import { calculateLine } from "../src/domain/pay-calc.ts";
import { availabilityConflicts } from "../src/domain/shift-eligibility.ts";
import { fromLondon, quietUntil } from "../src/domain/time.ts";
import { dataSchema, kindDef } from "../src/domain/register-kinds.ts";

test("bank holidays, including the ones that move", () => {
  assert.deepEqual(bankHolidays(2026, "england-and-wales"), ["2026-01-01", "2026-04-03", "2026-04-06", "2026-05-04", "2026-05-25", "2026-08-31", "2026-12-25", "2026-12-28"]);
  assert.deepEqual(bankHolidays(2027, "england-and-wales"), ["2027-01-01", "2027-03-26", "2027-03-29", "2027-05-03", "2027-05-31", "2027-08-30", "2027-12-27", "2027-12-28"]);
  assert.deepEqual(bankHolidays(2022, "scotland").filter((d) => d < "2022-02" || d > "2022-11"), ["2022-01-03", "2022-01-04", "2022-11-30", "2022-12-26", "2022-12-27"]);
  assert.ok(bankHolidays(2026, "northern-ireland").includes("2026-03-17") && bankHolidays(2026, "northern-ireland").includes("2026-07-13"));
});
const rules = { nightFrom: "23:00", nightTo: "06:00", holidays: new Set(["2026-12-28"]) }, rates = { night: 120, weekend: 150, holiday: 200 };
const split = (d1, t1, d2, t2, paid, r = rates) => Object.fromEntries(premiumMinutes(fromLondon(d1, t1), fromLondon(d2, t2), paid, r, rules).map((x) => [x.label, x.minutes]));
test("only the highest of two rates is paid, and minutes never add up to more than was worked", () => {
  // Friday 19:00 to Saturday 07:00: one weekday night hour, then the weekend rate from midnight.
  assert.deepEqual(split("2026-12-04", "19:00", "2026-12-05", "07:00", 720), { "Night hours": 60, "Weekend hours": 420 });
  assert.deepEqual(split("2026-12-27", "20:00", "2026-12-28", "08:00", 720), { "Weekend hours": 240, "Bank holiday hours": 480 });
  assert.deepEqual(split("2026-12-02", "09:00", "2026-12-02", "17:00", 480), {});
  assert.deepEqual(split("2026-12-02", "19:00", "2026-12-03", "07:00", 660), { "Night hours": 385 });
  assert.deepEqual(split("2026-12-05", "09:00", "2026-12-05", "17:00", 450), { "Weekend hours": 450 });
  assert.deepEqual(split("2026-12-05", "09:00", "2026-12-05", "17:00", 450, { night: null, weekend: null, holiday: null }), {});
  // The clocks go back at 02:00 on 25 October 2026, so that night has eight paid hours between 23:00 and 06:00.
  assert.deepEqual(split("2026-10-24", "23:00", "2026-10-25", "06:00", 480, { night: 120, weekend: null, holiday: null }), { "Night hours": 480 });
});
test("premium hours are part of basic hours, not added to them", () => {
  const line = calculateLine({ timesheets: [{ id: "a", reference: "T", hours: 12, overtimeHours: 2 }], rate: { id: "r", reference: "R", ratePence: 1300, overtimePercent: 150, premiums: rates, scope: "Default", from: "2026-01-01" }, premium: [{ label: "Night hours", percent: 120, minutes: 240 }], allowances: [], expenses: [], deductions: [], adjustments: [], newId: () => "x" });
  assert.equal(line.grossPence, 6 * 1300 + 4 * 1560 + 2 * 1950); assert.equal(line.regularMinutes, 600);
});
test("the minimum wage that applies is the one in force when the pay period starts", () => { assert.equal(wageRatesOn("2027-03-31").adult, 1271); assert.equal(wageRatesOn("2027-04-01").adult, 1321); assert.equal(wageRatesOn("2020-01-01"), null); });
test("holiday builds up at 12.07%, half an hour rounding up", () => { assert.equal(holidayHours(70 * 60), 8); assert.equal(holidayHours(68 * 60), 8); assert.equal(holidayHours(0), 0); assert.equal(holidayHours(37.3 * 60), 5); assert.equal(holidayHours(37.2 * 60), 4); });
test("screening finds gaps of more than 31 days, and none are hidden by overlapping jobs", () => {
  assert.equal(historyStarts("2026-06-01"), "2021-06-01"); assert.equal(historyStarts("2028-02-29"), "2023-03-01"); assert.equal(historyStarts("2026-06-01", "2024-07-01"), "2024-07-01");
  const jobs = [{ from: "2020-01-01", to: "2023-01-31" }, { from: "2022-01-01", to: "2022-06-01" }, { from: "2023-03-04", to: "2024-12-31" }, { from: "2025-02-03", to: "2026-05-31" }];
  assert.deepEqual(historyGaps(jobs, "2021-06-01", "2026-06-01"), [{ from: "2025-01-01", to: "2025-02-02", days: 33 }]);
  assert.equal(historyGaps([], "2021-06-01", "2026-06-01").length, 1); assert.equal(historyGaps([{ from: "2021-06-01", to: "2026-04-01" }], "2021-06-01", "2026-06-01")[0].days, 60);
});
test("tags carry their checkpoint and code, and nothing else is accepted", () => {
  const id = "0f8fad5b-d9cb-469f-a165-70867728950e"; assert.deepEqual(readTag(tagText(id, "A:7")), { id, code: "A:7" }); assert.equal(readTag("https://example.com"), null); assert.equal(readTag("VARDREN1:x:y"), null);
  assert.deepEqual(questionsOf("Shut?\n\n  Lit? "), ["Shut?", "Lit?"]); const m = metresBetween({ lat: 51.5, lng: -0.1 }, { lat: 51.501, lng: -0.1 }); assert.ok(m > 110 && m < 112);
});
test("availability warns outside the days and times given, and never blocks", () => {
  const free = [{ days: ["Monday", "Tuesday"], earliest: "08:00", latest: "18:00" }], at = (date, start, end) => availabilityConflicts({ date, start, end }, free);
  assert.equal(at("2026-12-07", "09:00", "17:00").length, 0); assert.equal(at("2026-12-09", "09:00", "17:00").length, 1); assert.equal(at("2026-12-07", "20:00", "04:00")[0].blocking, false);
  const s = dataSchema(kindDef("availability")); assert.equal(s.safeParse({ pattern: "Weekdays", days: ["Monday"], earliest: "", latest: "18:00" }).success, true); assert.equal(s.safeParse({ pattern: "x", days: ["Funday"] }).success, false);
});
test("quiet hours end at seven, whichever side of midnight it is", () => { assert.equal(quietUntil(new Date("2026-12-07T21:30:00Z")).toISOString(), "2026-12-08T07:00:00.000Z"); assert.equal(quietUntil(new Date("2026-07-07T02:00:00Z")).toISOString(), "2026-07-07T06:00:00.000Z"); assert.equal(quietUntil(new Date("2026-12-07T12:00:00Z")), null); });
