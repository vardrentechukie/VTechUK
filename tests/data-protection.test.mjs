import test from "node:test";
import assert from "node:assert/strict";
import { CURRENT_DPIA_VERSION, CURRENT_NOTICE_VERSION, baselineNotice, breachUrgency, dpAccess, needsAcknowledgement, notAConsent, requestDue } from "../src/domain/data-protection.ts";
import { dpia, riskBand, risks, score } from "../src/domain/dpia.ts";
import { needsSecondStep, roles } from "../src/domain/access.ts";
import { keepRules, fixedKeeping } from "../src/domain/retention.ts";
import { unfilled } from "../src/config/legal.ts";
const h = 3_600_000;

test("the notice is asked for once per version, and again when a new one is published", () => {
  assert.equal(needsAcknowledgement("2027.1", null), true);
  assert.equal(needsAcknowledgement("2027.1", undefined), true);
  assert.equal(needsAcknowledgement("2027.1", "2027.1"), false);
  assert.equal(needsAcknowledgement("2027.2", "2027.1"), true);
});

test("the baseline notice exists for everyone before anything is published, says it is not consent, and invents no company details", () => {
  const n = baselineNotice(unfilled, "Harbour Security");
  assert.equal(n.version, CURRENT_NOTICE_VERSION); assert.equal(n.dpiaVersion, CURRENT_DPIA_VERSION); assert.equal(n.custom, false);
  const text = JSON.stringify(n);
  assert.ok(text.includes(notAConsent)); assert.match(text, /ico\.org\.uk/); assert.match(text, /europe-west2/); assert.match(text, /complain to Harbour Security/);
  assert.match(text, /\[ICO registration number\]/, "placeholders stay until the real details are approved");
  assert.doesNotMatch(text, /\b\d{8}\b/, "no made-up company number");
});

test("the 72-hour breach clock: open, urgent from 48 hours, critical in the last 24, overdue after, and reported", () => {
  const found = new Date("2027-01-01T09:00:00Z"), due = new Date(+found + 72 * h);
  assert.equal(breachUrgency(due, new Date(+found + 1 * h), null).state, "open");
  assert.equal(breachUrgency(due, new Date(+found + 25 * h), null).state, "urgent");
  assert.equal(breachUrgency(due, new Date(+found + 50 * h), null).state, "critical");
  assert.equal(breachUrgency(due, new Date(+found + 73 * h), null).state, "overdue");
  assert.match(breachUrgency(due, new Date(+found + 80 * h), new Date(+found + 70 * h)).text, /in time/);
  assert.match(breachUrgency(due, new Date(+found + 80 * h), new Date(+found + 75 * h)).text, /after the 72 hours/);
});

test("a request is due one calendar month later, with paused days added, and month ends handled", () => {
  assert.equal(requestDue(new Date("2027-03-10T10:00:00Z")).toISOString().slice(0, 10), "2027-04-10");
  assert.equal(requestDue(new Date("2027-01-31T10:00:00Z")).toISOString().slice(0, 10), "2027-02-28");
  assert.equal(requestDue(new Date("2027-03-10T10:00:00Z"), 5).toISOString().slice(0, 10), "2027-04-15");
});

test("every role needs a second sign-in step, officers included", () => {
  for (const r of roles) assert.equal(needsSecondStep(r), true, r);
  assert.equal(needsSecondStep("officer"), true);
  assert.equal(needsSecondStep("platform"), true);
});

test("data protection settings: administrators see everything, supervisors the registers, controllers the notice, officers nothing", () => {
  const who = (caps) => dpAccess((c) => caps.includes(c));
  assert.equal(who(["admin.manage"]), "admin"); assert.equal(who(["compliance.manage", "ops.manage"]), "registers");
  assert.equal(who(["ops.manage", "live.read"]), "staff"); assert.equal(who(["record.create"]), "none");
});

test("the DPIA has ten risks that all fall to low once the measures are in place", () => {
  assert.equal(risks.length, 10);
  for (const r of risks) { assert.ok(score(r.residual) < score(r.inherent), r.id); assert.equal(riskBand(score(r.residual)), "low", r.id); }
  assert.equal(riskBand(20), "very-high"); assert.equal(riskBand(12), "high"); assert.equal(riskBand(9), "medium");
  const d = dpia(unfilled); assert.match(d.id, /2027\.1$/); assert.ok(d.sections.some((s) => s.id === "processors"));
});

test("retention: facilities logs can be kept for the statutory periods, and acknowledgements are kept at least six years", () => {
  const fm = keepRules.find((r) => r.id === "fm_logs");
  assert.ok(fm); assert.ok(fm.months.every((m) => m >= 72)); assert.ok(fm.months.includes(480));
  assert.ok(fixedKeeping.some((k) => k.id === "dp_acks" && k.months >= 72));
});
