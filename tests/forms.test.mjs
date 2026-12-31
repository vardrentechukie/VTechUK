import test from "node:test";
import assert from "node:assert/strict";
import { check, formQuestion, unansweredIn } from "../src/domain/forms.ts";

const qs = [
  formQuestion.parse({ q: "Is the fire door shut?", type: "yesno", pass: "yes" }),
  formQuestion.parse({ q: "Server room temperature", type: "number", min: 15, max: 25, unit: "°C" }),
  formQuestion.parse({ q: "Condition of the lift", type: "choice", options: ["Good", "Fair", "Out of order"], fail: ["Out of order"] }),
  formQuestion.parse({ q: "Anything else?", type: "text", required: false }),
];
test("good answers pass, and each kind of bad answer is a problem with a reason", () => {
  assert.deepEqual(check(qs, [{ q: "Is the fire door shut?", a: "Yes" }, { q: "Server room temperature", a: "21" }, { q: "Condition of the lift", a: "Fair" }]), { problems: [], invalid: null, checks: 3 });
  const bad = check(qs, [{ q: "Is the fire door shut?", a: "No" }, { q: "Server room temperature", a: "31.5" }, { q: "Condition of the lift", a: "Out of order" }]);
  assert.deepEqual(bad.problems.map((x) => x.why), ["Expected Yes", "Above 25 °C", "Marked as a problem"]);
});
test("answers the form does not accept are refused, and required questions must be answered", () => {
  assert.equal(check(qs, [{ q: "Server room temperature", a: "warm" }]).invalid, "Server room temperature");
  assert.equal(check(qs, [{ q: "Condition of the lift", a: "Broken" }]).invalid, "Condition of the lift");
  assert.equal(unansweredIn(qs, [{ q: "Is the fire door shut?", a: "Yes" }]), "Server room temperature");
  assert.equal(unansweredIn(qs, [{ q: "Is the fire door shut?", a: "Yes" }, { q: "Server room temperature", a: "20" }, { q: "Condition of the lift", a: "Good" }]), null);
});
test("a choice question needs two answers, and limits must be the right way round", () => {
  assert.equal(formQuestion.safeParse({ q: "Pick one", type: "choice", options: ["Only"] }).success, false);
  assert.equal(formQuestion.safeParse({ q: "Reading", type: "number", min: 10, max: 5 }).success, false);
});
