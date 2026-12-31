import test from "node:test";
import assert from "node:assert/strict";
import { amountForMinutes, calculateLine, fingerprint, kindTotals, multiplierPercent, pickRate, poundsToPence } from "../src/domain/pay-calc.ts";
import { approvalBlockers, canMove } from "../src/domain/pay-run.ts";

let n = 0;
const newId = () => `id-${++n}`;
const rate = { id: "r1", reference: "RAT-1", ratePence: 1250, overtimePercent: 150, scope: "Default", from: "2026-01-01" };
const base = { timesheets: [], rate, allowances: [], expenses: [], deductions: [], adjustments: [], newId };

test("pay is whole pence, rounded half up once per element", () => {
  assert.equal(amountForMinutes(450, 1250), 9375); // 7.5 hours at 12.50
  assert.equal(amountForMinutes(1, 1250), 21); // 20.83p rounds to 21p
  assert.equal(amountForMinutes(600, 1250, 150), 18750);
  assert.equal(amountForMinutes(0, 1250), 0);
  assert.equal(amountForMinutes(20, 1099, 100), 366); // 366.33
  assert.equal(amountForMinutes(30, 1001, 100), 501); // 500.5 rounds up
  for (const bad of [[-1, 100, 100], [1.5, 100, 100], [Number.NaN, 1, 1], [1e15, 1e6, 500]]) assert.throws(() => amountForMinutes(...bad));
});

test("a thousand small amounts add up with no floating-point drift", () => {
  let total = 0; for (let i = 0; i < 1000; i += 1) total += amountForMinutes(7, 1099);
  assert.equal(total, 1000 * 128); // 7 minutes at 10.99 is 128.2p, so 128p each
});

test("multipliers are validated", () => {
  assert.equal(multiplierPercent(1.5, "x"), 150);
  assert.equal(multiplierPercent("2", "x"), 200);
  assert.equal(multiplierPercent(undefined, "x"), null);
  for (const bad of [0.5, 6, "abc", -1, Infinity]) assert.throws(() => multiplierPercent(bad, "x"), /between 1 and 5/);
});

test("the most specific, most recent active rate wins", () => {
  const rec = (o) => ({ id: o.ref, reference: o.ref, scope: "Default", employeeId: null, role: null, hourly: 10, overtimeMultiplier: 1.5, from: "2026-01-01", status: "active", ...o });
  const rates = [rec({ ref: "D1" }), rec({ ref: "D2", from: "2026-06-01", hourly: 11 }), rec({ ref: "D3", from: "2027-01-01", hourly: 99 }), rec({ ref: "R1", scope: "Role", role: "Door Supervisor", hourly: 13 }), rec({ ref: "E1", scope: "Employee", employeeId: "emp", hourly: 15 }), rec({ ref: "X", status: "superseded", hourly: 50 })];
  assert.equal(pickRate(rates, { id: "other", jobTitle: null }, "2026-12-31").reference, "D2");
  assert.equal(pickRate(rates, { id: "other", jobTitle: "door supervisor" }, "2026-12-31").ratePence, 1300);
  assert.equal(pickRate(rates, { id: "emp", jobTitle: "Door Supervisor" }, "2026-12-31").ratePence, 1500);
  assert.equal(pickRate(rates, { id: "other", jobTitle: null }, "2025-12-31"), null);
  assert.equal(pickRate([], { id: "a", jobTitle: null }, "2026-12-31"), null);
});

test("a line combines basic hours, overtime, allowances, expenses and agreed deductions", () => {
  const out = calculateLine({ ...base, timesheets: [{ id: "t1", reference: "TMS-1", hours: 40, overtimeHours: 5 }, { id: "t2", reference: "TMS-2", hours: 8, overtimeHours: 0 }], allowances: [{ id: "a1", reference: "ALW-1", label: "Travel allowance", amountPence: 2000 }], expenses: [{ id: "e1", reference: "EXP-1", label: "Expenses: Travel", amountPence: 1999 }], deductions: [{ id: "d1", reference: "DED-1", label: "Agreed repayment", amountPence: 5000 }] });
  assert.equal(out.regularMinutes, 43 * 60); assert.equal(out.overtimeMinutes, 300);
  assert.equal(out.elements.find((e) => e.code === "regular").amountPence, 43 * 1250);
  assert.equal(out.elements.find((e) => e.code === "overtime").amountPence, Math.round(5 * 1250 * 1.5));
  assert.equal(out.grossPence, 43 * 1250 + 9375 + 2000);
  assert.equal(out.reimbursementPence, 1999); assert.equal(out.deductionPence, 5000);
  assert.deepEqual(out.issues, []);
  assert.deepEqual(out.sources.map((s) => s.id).sort(), ["a1", "d1", "e1", "t1", "t2"]);
});

test("missing rate blocks the line, a missing overtime multiplier warns, and bad data is refused", () => {
  const sheets = [{ id: "t", reference: "TMS-9", hours: 10, overtimeHours: 2 }];
  const none = calculateLine({ ...base, rate: null, timesheets: sheets });
  assert.equal(none.issues[0].severity, "blocking"); assert.equal(none.grossPence, 0);
  const noMultiplier = calculateLine({ ...base, rate: { ...rate, overtimePercent: null }, timesheets: sheets });
  assert.equal(noMultiplier.issues[0].severity, "warning"); assert.equal(noMultiplier.grossPence, 10 * 1250);
  assert.throws(() => calculateLine({ ...base, timesheets: [{ id: "t", reference: "TMS-1", hours: 2, overtimeHours: 3 }] }), /more overtime than total hours/);
  assert.throws(() => calculateLine({ ...base, timesheets: [{ id: "t", reference: "TMS-1", hours: "abc", overtimeHours: 0 }] }), /not a valid amount/);
  const negative = calculateLine({ ...base, deductions: [{ id: "d", reference: "DED-2", label: "x", amountPence: 100 }] });
  assert.equal(negative.issues[0].severity, "blocking");
});

test("adjustments are kept and counted by kind", () => {
  const adjustments = [{ id: "j1", code: "adjustment", kind: "pay", label: "Backpay", amountPence: 1000 }, { id: "j2", code: "adjustment", kind: "deduction", label: "Overpayment", amountPence: 400 }];
  const out = calculateLine({ ...base, adjustments });
  assert.deepEqual([out.grossPence, out.deductionPence], [1000, 400]);
  assert.deepEqual(kindTotals(adjustments), { grossPence: 1000, reimbursementPence: 0, deductionPence: 400 });
});

test("the fingerprint changes when any figure changes, and ignores generated ids", () => {
  const sheets = [{ id: "t1", reference: "TMS-1", hours: 8, overtimeHours: 0 }];
  const one = calculateLine({ ...base, timesheets: sheets }), two = calculateLine({ ...base, timesheets: sheets });
  assert.equal(fingerprint(one), fingerprint(two));
  assert.notEqual(fingerprint(one), fingerprint(calculateLine({ ...base, timesheets: [{ ...sheets[0], hours: 9 }] })));
});

test("pounds typed by a person become exact pence", () => {
  assert.equal(poundsToPence("12.5", "x"), 1250); assert.equal(poundsToPence("0.07", "x"), 7); assert.equal(poundsToPence("100", "x"), 10000); assert.equal(poundsToPence("19.99", "x"), 1999);
  for (const bad of ["1.234", "-1", "1e3", "", "abc", "£5"]) assert.throws(() => poundsToPence(bad, "x"), /two decimal places/);
});

test("pay run states and approval blockers", () => {
  assert.ok(canMove("draft", "approved") && canMove("approved", "draft") && canMove("approved", "locked"));
  assert.ok(!canMove("draft", "locked") && !canMove("locked", "draft") && !canMove("locked", "approved"));
  const ok = { lineCount: 1, lines: [{ employeeName: "A", issues: [{ severity: "warning", message: "w" }] }], stale: false, approverId: "u2", calculatorId: "u1", requireSecondPerson: true };
  assert.deepEqual(approvalBlockers(ok), []);
  assert.equal(approvalBlockers({ ...ok, lineCount: 0 }).length, 1);
  assert.match(approvalBlockers({ ...ok, stale: true })[0], /Recalculate/);
  assert.match(approvalBlockers({ ...ok, lines: [{ employeeName: "A", issues: [{ severity: "blocking", message: "No rate" }] }] })[0], /A: No rate/);
  assert.match(approvalBlockers({ ...ok, approverId: "u1" })[0], /different person/);
  assert.deepEqual(approvalBlockers({ ...ok, approverId: "u1", requireSecondPerson: false }), []);
});

test("a site's rate beats job-title and default rates, a person's own rate beats the site, and a site rate for a job title beats the site's general rate", () => {
  const rec = (o) => ({ id: o.ref, reference: o.ref, scope: "Default", employeeId: null, role: null, siteId: null, hourly: 10, overtimeMultiplier: 1.5, from: "2026-01-01", status: "active", ...o });
  const rates = [rec({ ref: "D" }), rec({ ref: "R", scope: "Role", role: "Supervisor", hourly: 13 }), rec({ ref: "S", scope: "Site", siteId: "dock", hourly: 14 }), rec({ ref: "SR", scope: "Site", siteId: "dock", role: "Supervisor", hourly: 16 }), rec({ ref: "E", scope: "Employee", employeeId: "emp", hourly: 20 })];
  assert.equal(pickRate(rates, { id: "a", jobTitle: null }, "2026-12-31", "dock").reference, "S");
  assert.equal(pickRate(rates, { id: "a", jobTitle: "Supervisor" }, "2026-12-31", "dock").reference, "SR");
  assert.equal(pickRate(rates, { id: "a", jobTitle: "Supervisor" }, "2026-12-31", "mall").reference, "R");
  assert.equal(pickRate(rates, { id: "a", jobTitle: null }, "2026-12-31").reference, "D");
  assert.equal(pickRate(rates, { id: "emp", jobTitle: "Supervisor" }, "2026-12-31", "dock").reference, "E");
});
