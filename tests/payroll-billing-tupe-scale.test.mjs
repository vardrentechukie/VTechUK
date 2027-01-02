import test from "node:test";
import assert from "node:assert/strict";
import { calculateHolidayPay, splitWeeklyOvertimeBands } from "../src/domain/pay-calc.ts";
import { calculateRetainerAndVariance, partialCredit, poBurnDown, priceBillableShift } from "../src/domain/invoice.ts";
import { eliDate, parseEliCsv, validateTupeReadiness } from "../src/domain/tupe.ts";
import { evaluateShiftAutoApproval } from "../src/domain/pay-by-exception.ts";

const bands = [{ name: "Overtime band 1", afterWeeklyMinutes: 2400, percent: 125 }, { name: "Overtime band 2", afterWeeklyMinutes: 2880, percent: 150 }];
const sum = (s) => s.reduce((n, x) => n + x.minutes, 0);
test("weekly overtime bands: 35, 44 and 54 hours, every minute accounted for", () => {
  assert.deepEqual(splitWeeklyOvertimeBands(35 * 60, bands), [{ name: "Basic", minutes: 2100, percent: 100 }]);
  assert.deepEqual(splitWeeklyOvertimeBands(44 * 60, bands), [{ name: "Basic", minutes: 2400, percent: 100 }, { name: "Overtime band 1", minutes: 240, percent: 125 }]);
  const w54 = splitWeeklyOvertimeBands(54 * 60, bands);
  assert.deepEqual(w54.map((x) => x.minutes), [2400, 480, 360]); assert.equal(sum(w54), 3240);
  assert.equal(sum(splitWeeklyOvertimeBands(2401, [...bands].reverse())), 2401, "order given does not matter");
  assert.deepEqual(splitWeeklyOvertimeBands(0, bands), []);
  assert.deepEqual(splitWeeklyOvertimeBands(600, []), [{ name: "Basic", minutes: 600, percent: 100 }]);
});

test("holiday pay: fixed tracks leave, irregular builds up 12.07%, rolled-up pays 12.07% now, in whole pence", () => {
  assert.deepEqual([calculateHolidayPay(100000, 6000, "fixed").payNowPence, calculateHolidayPay(100000, 6000, "fixed").accruedPence], [0, 0]);
  const acc = calculateHolidayPay(100000, 6000, "irregular_accrued"); assert.equal(acc.payNowPence, 0); assert.equal(acc.accruedPence, 12070); assert.equal(acc.accruedMinutes, 724);
  const rolled = calculateHolidayPay(123457, 6000, "rolled_up_1207"); assert.equal(rolled.payNowPence, 14901); assert.ok(Number.isInteger(rolled.payNowPence));
});

const rate = { hourlyPence: 2000, nightPercent: 120, weekendPercent: 110, holidayPercent: 200, overtimePercent: 150, calloutFlatPence: 5000 };
test("a shift is charged once per minute at the first enhancement that applies, plus any call-out", () => {
  assert.equal(priceBillableShift({ minutes: 480 }, rate).pence, 16000);
  const p = priceBillableShift({ minutes: 600, night: 300, weekend: 600 }, rate);
  assert.equal(p.pence, 12000 + 11000);
  assert.equal(priceBillableShift({ minutes: 60, holiday: 60, night: 60 }, rate).pence, 4000, "bank holiday wins");
  assert.equal(priceBillableShift({ minutes: 60, callout: true }, rate).pence, 7000);
});

test("retainer against hours, and PO burn-down warning from 80% and over the limit", () => {
  assert.equal(calculateRetainerAndVariance(500000, 6000, 5400).state, "under"); assert.equal(calculateRetainerAndVariance(500000, 6000, 5400).deliveredPercent, 90);
  assert.equal(poBurnDown(100000, 50000, 20000).state, "ok");
  assert.equal(poBurnDown(100000, 60000, 20000).state, "warn");
  assert.equal(poBurnDown(100000, 90000, 20000).state, "over"); assert.equal(poBurnDown(100000, 90000, 20000).leftPence, -10000);
  assert.equal(poBurnDown(null, 1, 1).state, "none");
});

test("a partial credit note takes chosen lines and amounts, never more than invoiced", () => {
  const lines = [{ text: "Guarding", quantity: 4000, unit: "hours", pence: 1800 }, { text: "Call-out", quantity: 100, unit: "each", pence: 5000 }];
  const ok = partialCredit(lines, [{ index: 0, quantity: 800 }]); assert.deepEqual(ok.errors, []); assert.equal(ok.lines[0].pence, -1800); assert.equal(ok.lines[0].quantity, 800);
  assert.match(partialCredit(lines, [{ index: 0, quantity: 5000 }]).errors[0], /more than was invoiced/);
  assert.match(partialCredit(lines, [{ index: 5, quantity: 1 }]).errors[0], /not on the invoice/);
});

const csv = `Full name,Email,Employee number,Job title,Continuous service date,Hourly rate,Holiday balance hours,SIA licence number,SIA expiry,BS7858 carried over
Amira Khan,amira@example.com,E1,Security officer,03/04/2019,£13.85,22.5,1234 5678 9012 3456,2028-01-01,yes
Ben Ode,ben@example,E2,Officer,2020-01-01,13.50,0,,,no
Cara Lee,cara@example.com,E3,Officer,31/02/2020,13.50,0,,,no
Dan Moss,dan@example.com,E4,Officer,2021-05-05,,0,,,no`;
test("ELI import: good rows kept, bad email, impossible date and missing rate reported by line", () => {
  const r = parseEliCsv(csv);
  assert.equal(r.rows.length, 1);
  assert.deepEqual({ ...r.rows[0], line: undefined }, { line: undefined, fullName: "Amira Khan", email: "amira@example.com", employeeNo: "E1", jobTitle: "Security officer", continuousServiceDate: "2019-04-03", protectedHourlyPence: 1385, holidayBasis: "fixed", holidayBalanceMinutes: 1350, siaLicenceNumber: "1234567890123456", siaExpiry: "2028-01-01", bs7858CarriedOver: true, preTransferVettingRef: "", termsNotes: "" });
  assert.deepEqual(r.errors.map((e) => e.line), [3, 4, 5]);
  assert.match(r.errors[0].message, /Email/); assert.match(r.errors[1].message, /not a date/); assert.match(r.errors[2].message, /Hourly rate/);
  assert.equal(eliDate("29/02/2024"), "2024-02-29"); assert.equal(eliDate("29/02/2023"), null);
  assert.match(parseEliCsv("Name,Email\nA,b@c.d").errors[0].message, /Columns missing/);
});

test("TUPE readiness: blocks on missing ELI or consultation, warns on late ELI, and turns missing vetting into follow-ups", () => {
  const e = [{ email: "a@x.com", fullName: "A", continuousServiceDate: "2019-01-01", protectedHourlyPence: 1300, siaLicenceNumber: "", siaExpiry: null, bs7858CarriedOver: false, holidayBasis: "fixed" }];
  const blocked = validateTupeReadiness({ transferDate: "2027-03-01", eliReceivedOn: null, consultationStartedOn: null }, e);
  assert.equal(blocked.ready, false); assert.equal(blocked.blockers.length, 2);
  const late = validateTupeReadiness({ transferDate: "2027-03-01", eliReceivedOn: "2027-02-15", consultationStartedOn: "2027-01-10" }, e, 1271);
  assert.equal(late.ready, true); assert.match(late.warnings[0], /28 days/);
  assert.deepEqual(late.followUps.map((f) => f.what.split(":")[0]), ["SIA licence number missing", "BS 7858 screening not carried over"]);
  assert.match(validateTupeReadiness({ transferDate: "2027-03-01", eliReceivedOn: "2027-01-01", consultationStartedOn: "2027-01-10" }, [{ ...e[0], protectedHourlyPence: 1000 }], 1271).warnings.join(), /National Living Wage/);
});

const clean = { startedAt: new Date("2027-01-05T08:00:00Z"), finishedAt: new Date("2027-01-05T16:00:00Z"), scheduledMinutes: 450, workedMinutes: 455, breakMinutes: 30, plannedBreakMinutes: 30, overtime: false, adHoc: false, openIncident: false, geofenceOk: true, missedLoneChecks: 0, startReview: null };
const rule = { autoApprove: true, toleranceMinutes: 10, requireGeofence: true };
test("pay by exception: a clean shift is approved, anything doubtful is kept with its reasons", () => {
  assert.deepEqual(evaluateShiftAutoApproval(clean, rule), { autoApprove: true, reasons: [] });
  assert.match(evaluateShiftAutoApproval({ ...clean, workedMinutes: 500 }, rule).reasons[0], /more than 10 minutes out/);
  assert.match(evaluateShiftAutoApproval({ ...clean, geofenceOk: false }, rule).reasons[0], /away from the site/);
  assert.equal(evaluateShiftAutoApproval({ ...clean, geofenceOk: null }, { ...rule, requireGeofence: false }).autoApprove, true);
  assert.match(evaluateShiftAutoApproval({ ...clean, overtime: true }, rule).reasons[0], /overtime/);
  assert.match(evaluateShiftAutoApproval({ ...clean, finishedAt: null }, rule).reasons[0], /Clock-in or clock-out/);
  assert.equal(evaluateShiftAutoApproval(clean, { ...rule, autoApprove: false }).autoApprove, false);
});

test("band minutes inside a shift count the hours already worked that week", async () => {
  const { bandShare } = await import("../src/domain/pay-calc.ts");
  assert.deepEqual(bandShare(2300, 480, bands), [{ name: "Overtime band 1", minutes: 380, percent: 125 }]);
  assert.deepEqual(bandShare(2800, 480, bands), [{ name: "Overtime band 1", minutes: 80, percent: 125 }, { name: "Overtime band 2", minutes: 400, percent: 150 }]);
  assert.deepEqual(bandShare(0, 480, bands), []);
});

test("a monthly fee is charged once for each whole calendar month in the period", async () => {
  const { wholeMonths } = await import("../src/domain/invoice.ts");
  assert.equal(wholeMonths("2027-01-01", "2027-03-31"), 3); assert.equal(wholeMonths("2027-01-15", "2027-03-31"), 2);
  assert.equal(wholeMonths("2027-02-01", "2027-02-28"), 1); assert.equal(wholeMonths("2027-02-01", "2027-02-27"), 0); assert.equal(wholeMonths("2027-12-01", "2028-01-31"), 2);
});
