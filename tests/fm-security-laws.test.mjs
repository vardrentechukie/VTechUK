// UK security, employment and facilities rules: every branch.
import assert from "node:assert/strict";
import test from "node:test";
import { asbestosRisk, calculateFGas, evaluatePermitGate, evaluateWaterTemp, isHigherRisk, nextDue, rag, regimeOf, slaDue } from "../src/domain/fm-laws.ts";
import { acsFindings, compensatoryRest, martynTier, overSevenDays, overseasCheckNeeded, riddorDeadline, shiftNotice, siaChecks, sspFor, sspWeekly, twelveWeekReview, unfairDismissalProtected, unionNoticeNeeded } from "../src/domain/security-laws.ts";

test("Martyn's Law tiers by expected capacity", () => {
  assert.equal(martynTier(199), "none"); assert.equal(martynTier(200), "standard"); assert.equal(martynTier(799), "standard"); assert.equal(martynTier(800), "enhanced"); assert.equal(martynTier(null), "none");
});
test("SIA: first aid by licence, refresher before renewal, overseas check blocks", () => {
  const t = (title, expires = null) => ({ title, expires, valid: true });
  assert.ok(siaChecks({ licenceType: "SIA Door Supervision", licenceExpires: "2030-01-01", training: [], overseas: "none" }, "2027-01-10").some((f) => f.code === "first-aid-efaw"));
  assert.equal(siaChecks({ licenceType: "SIA Door Supervision", licenceExpires: "2030-01-01", training: [t("Emergency First Aid at Work")], overseas: "none" }, "2027-01-10").length, 0);
  assert.ok(siaChecks({ licenceType: "SIA Close Protection", licenceExpires: "2030-01-01", training: [t("Emergency First Aid at Work")], overseas: "none" }, "2027-01-10").some((f) => f.code === "first-aid-l3"), "EFAW is not enough for close protection");
  assert.equal(siaChecks({ licenceType: "SIA Close Protection", licenceExpires: "2030-01-01", training: [t("First Aid at Work")], overseas: "none" }, "2027-01-10").length, 0);
  assert.ok(siaChecks({ licenceType: "SIA Security Guarding", licenceExpires: "2027-03-01", training: [t("EFAW")], overseas: "none" }, "2027-01-10").some((f) => f.code === "refresher"));
  assert.equal(siaChecks({ licenceType: "SIA Security Guarding", licenceExpires: "2027-03-01", training: [t("EFAW"), t("Security guard refresher")], overseas: "none" }, "2027-01-10").length, 0);
  assert.ok(siaChecks({ licenceType: "SIA CCTV", licenceExpires: null, training: [], overseas: "needs_check" }, "2027-01-10").some((f) => f.code === "overseas" && f.blocking));
  assert.equal(overseasCheckNeeded([{ from: "2020-01-01", to: "2020-08-01" }], "2027-01-10"), true); assert.equal(overseasCheckNeeded([{ from: "2020-01-01", to: "2020-05-01" }], "2027-01-10"), false); assert.equal(overseasCheckNeeded([{ from: "2010-01-01", to: "2011-01-01" }], "2027-01-10"), false);
});
test("ACS: personal service companies block, non-ACS subcontractors are flagged", () => {
  assert.ok(acsFindings({ employmentType: "psc_flagged" })[0].blocking); assert.equal(acsFindings({ employmentType: "paye" }).length, 0); assert.equal(acsFindings({ employmentType: "subcontractor", subcontractorAcs: false })[0].code, "acs-2.4.1");
});
test("RIDDOR deadlines", () => {
  assert.equal(riddorDeadline("fatal", "2027-01-10").due, "2027-01-10"); assert.equal(riddorDeadline("specified_injury", "2027-01-10").due, "2027-01-20"); assert.equal(riddorDeadline("dangerous_occurrence", "2027-01-10").days, 10); assert.equal(riddorDeadline("over_7_day", "2027-01-10").due, "2027-01-25");
  assert.equal(overSevenDays("2027-01-01", "2027-01-09", "2027-01-20"), false); assert.equal(overSevenDays("2027-01-01", "2027-01-10", "2027-01-20"), true);
});
test("day-one SSP: the lower of the weekly rate or 80% of earnings, no waiting days", () => {
  assert.equal(sspWeekly(400), 123.25); assert.equal(sspWeekly(100), 80); assert.equal(sspWeekly(0), 0); assert.equal(sspFor(400, 1, 5), 24.65); assert.equal(sspFor(400, 2, 0), 0);
});
test("Employment Rights Act: six months from 2027, union notice, shift notice, 12-week review", () => {
  assert.equal(unfairDismissalProtected("2026-08-01", "2027-01-15").protectedNow, false); assert.equal(unfairDismissalProtected("2026-08-01", "2027-02-01").protectedNow, true); assert.equal(unfairDismissalProtected("2026-03-01", "2026-12-01").protectedNow, false);
  assert.equal(unfairDismissalProtected("2026-03-01", "2026-12-01").from, "2027-01-01"); assert.equal(unfairDismissalProtected("2024-06-01", "2026-12-01").from, "2026-06-01");
  assert.equal(unionNoticeNeeded("2026-12-31"), false); assert.equal(unionNoticeNeeded("2027-01-01"), true);
  const n = shiftNotice(new Date("2027-01-10T08:00:00Z"), new Date("2027-01-11T08:00:00Z"), 12, 13.5, true); assert.equal(n.hours, 24); assert.equal(n.short, true); assert.equal(n.payEstimate, 162);
  assert.equal(shiftNotice(new Date("2027-01-01T08:00:00Z"), new Date("2027-01-11T08:00:00Z"), 12, 13.5, true).payEstimate, 0);
  assert.equal(twelveWeekReview(Array(12).fill(40), 30).flag, true); assert.equal(twelveWeekReview(Array(11).fill(40), 30).flag, false); assert.equal(twelveWeekReview(Array(12).fill(31), 30).flag, false);
});
test("compensatory rest owed where rest falls under 11 hours", () => {
  const r = compensatoryRest([{ start: new Date("2027-01-10T07:00:00Z"), end: new Date("2027-01-10T19:00:00Z") }, { start: new Date("2027-01-11T03:00:00Z"), end: new Date("2027-01-11T15:00:00Z") }, { start: new Date("2027-01-12T07:00:00Z"), end: new Date("2027-01-12T19:00:00Z") }]);
  assert.equal(r.owedHours, 3); assert.equal(r.gaps.length, 1);
});
test("F-Gas: CO2-equivalent tonnes and leak-check intervals", () => {
  assert.deepEqual(calculateFGas("R410A", 2, false).intervalMonths, null); assert.equal(calculateFGas("R410A", 10, false).co2eTonnes, 20.88); assert.equal(calculateFGas("R410A", 10, false).intervalMonths, 12); assert.equal(calculateFGas("R410A", 10, true).intervalMonths, 24);
  assert.equal(calculateFGas("R404A", 20, false).intervalMonths, 6); assert.equal(calculateFGas("R404A", 200, false).intervalMonths, 3); assert.equal(calculateFGas("R404A", 200, true).intervalMonths, 6); assert.equal(calculateFGas("R32", 7.41, false).intervalMonths, 12);
});
test("water temperatures", () => {
  assert.equal(evaluateWaterTemp("cold", 19.9).compliant, true); assert.equal(evaluateWaterTemp("cold", 20).compliant, false); assert.equal(evaluateWaterTemp("hot", 50).compliant, true); assert.equal(evaluateWaterTemp("hot", 49.5).compliant, false); assert.equal(evaluateWaterTemp("tmv", 41).compliant, true); assert.equal(evaluateWaterTemp("tmv", 45).compliant, false);
});
test("statutory maintenance: next due and RAG", () => {
  assert.equal(nextDue("2027-01-10", regimeOf("loler-people").every), "2027-07-10"); assert.equal(nextDue("2027-01-10", regimeOf("fire-alarm").every), "2027-01-17"); assert.equal(nextDue("2027-01-10", regimeOf("eicr").every), "2032-01-10");
  assert.equal(rag("2027-01-09", "2027-01-10"), "overdue"); assert.equal(rag("2027-02-01", "2027-01-10"), "due_soon"); assert.equal(rag("2027-03-01", "2027-01-10"), "compliant"); assert.equal(rag(null, "2027-01-10"), "unknown");
  assert.match(regimeOf("tm44").note, /12 kW/);
});
test("permit to work gate refuses every unsafe case", () => {
  const ok = { type: "Hot works", today: "2027-01-10", contractor: { insuranceExpires: "2027-06-01", isSecurity: false, acsApproved: false, active: true }, rams: { status: "approved", validUntil: null }, fireWatch: true, isolationConfirmed: false, asbestosSignOff: false, asbestosNeedsSurvey: false };
  assert.deepEqual(evaluatePermitGate(ok), []);
  assert.equal(evaluatePermitGate({ ...ok, contractor: { ...ok.contractor, insuranceExpires: "2027-01-01" } }).length, 1);
  assert.equal(evaluatePermitGate({ ...ok, rams: { status: "pending", validUntil: null } }).length, 1);
  assert.equal(evaluatePermitGate({ ...ok, fireWatch: false }).length, 1);
  assert.equal(evaluatePermitGate({ ...ok, contractor: { ...ok.contractor, isSecurity: true } }).length, 1);
  assert.equal(evaluatePermitGate({ ...ok, type: "Electrical isolation", fireWatch: false }).length, 1);
  assert.equal(evaluatePermitGate({ ...ok, type: "Intrusive fabric", asbestosNeedsSurvey: true }).length, 2);
  assert.ok(evaluatePermitGate({ ...ok, contractor: null }).length >= 1);
});
test("SLAs, higher-risk buildings and asbestos scores", () => {
  assert.equal(+slaDue(new Date("2027-01-10T08:00:00Z"), "P1"), +new Date("2027-01-10T10:00:00Z")); assert.equal(+slaDue(new Date("2027-01-10T08:00:00Z"), "P4"), +new Date("2027-01-13T08:00:00Z"));
  assert.equal(isHigherRisk({ heightMetres: 18, residentialUnits: 2 }), true); assert.equal(isHigherRisk({ storeys: 7, residentialUnits: 1 }), false); assert.equal(isHigherRisk({ heightMetres: 12, storeys: 6, residentialUnits: 40 }), false);
  assert.equal(asbestosRisk(10), "high"); assert.equal(asbestosRisk(4), "very low");
});
