import assert from "node:assert/strict";
import { test } from "node:test";
import { conflictHelp, helpFor } from "../src/domain/conflict-help.ts";
import { missing, nextStages, onboarding, runsOut, splitName, stages } from "../src/domain/people.ts";
import { judge } from "../src/domain/shift-eligibility.ts";
import { fromLondon } from "../src/domain/time.ts";

const today = "2027-01-04", site = { id: "s1", name: "Dock", inductionRequired: true, licenceType: "" }, paper = (kind, status, expires = null, x = {}) => ({ kind, title: kind === "licence" ? "SIA Security Guarding" : kind, status, expires, siteId: null, ...x });
const base = { stage: "onboarding", phone: "07700 900123", startsOn: today, employmentType: "permanent", every: false, guards: true, sites: [site], joined: true, papers: [paper("licence", "valid", "2028-01-01"), paper("right-to-work", "valid"), paper("screening", "cleared"), paper("induction", "valid", null, { siteId: "s1" })], hasRate: true, modules: { people: true, compliance: true, payroll: true } };
const left = (x) => missing(onboarding({ ...base, ...x }, today)).map((s) => [s.id, s.state]);
test("the checklist is empty only when everything is really on file", () => {
  assert.deepEqual(left({}), []);
  assert.deepEqual(left({ papers: [] }).map(([id]) => id), ["right-to-work", "licence", "screening", "induction-s1"]);
  assert.deepEqual(left({ phone: "", joined: false, hasRate: false }).map(([id]) => id), ["contact", "pay", "account"]);
});
test("a paper that is unchecked, expired, or runs out today is told apart", () => {
  const licence = (...a) => left({ papers: [...base.papers.slice(1), paper("licence", ...a)] });
  assert.deepEqual(licence("unchecked", "2028-01-01"), [["licence", "check"]]); assert.deepEqual(licence("valid", "2027-01-03"), [["licence", "expired"]]); assert.deepEqual(licence("valid", "2027-01-04"), [], "still good on its last day"); assert.deepEqual(licence("expired"), [["licence", "expired"]]);
});
test("a site that needs one kind of licence is not satisfied by another, or by an induction somewhere else", () => {
  assert.deepEqual(left({ sites: [{ ...site, licenceType: "SIA CCTV" }] }), [["licence-SIA CCTV", "todo"]]);
  assert.deepEqual(left({ papers: [...base.papers.slice(0, 3), paper("induction", "valid", null, { siteId: "s2" })] }), [["induction-s1", "todo"]]);
});
test("office staff are not chased for a licence, and modules that are off ask for nothing", () => {
  assert.deepEqual(left({ guards: false, papers: base.papers.slice(1, 3) }), []);
  assert.deepEqual(left({ papers: [], hasRate: null, modules: { people: true, compliance: false, payroll: false } }), []);
});
test("the soonest paper to run out is found inside the warning time only", () => {
  const list = [paper("licence", "valid", "2027-02-20"), paper("training", "valid", "2027-01-20"), paper("training", "unchecked", "2027-01-05"), paper("screening", "cleared", "2029-01-01")];
  assert.equal(runsOut(list, today).expires, "2027-01-20"); assert.equal(runsOut(list, today, 10), null);
});
test("every stage can be left, and coming back always goes through onboarding", () => {
  for (const s of stages) assert.ok(nextStages[s.id].length, s.id);
  assert.deepEqual(nextStages.left.map((n) => n.to), ["onboarding"]); assert.ok(!nextStages.applicant.some((n) => n.to === "active"));
  assert.deepEqual(splitName("Mary Ann Boyd"), { first: "Mary Ann", last: "Boyd" }); assert.deepEqual(splitName("Cher"), { first: "Cher", last: "" });
});
const facts = { name: "A", active: true, everySite: false, siteIds: ["s1"], startsOn: null, endsOn: null, optedOut: false, others: [], items: [] }, rules = { permanentPresence: false, people: false, compliance: false, minRestHours: 11, maxShiftHours: 13 }, shift = { siteId: "s1", start: fromLondon("2027-01-04", "07:00"), end: fromLondon("2027-01-04", "19:00"), breakMinutes: 0 };
test("suspended people and applicants are stopped, and someone being taken on is a warning", () => {
  const on = (x) => judge(shift, { ...facts, ...x }, { licenceType: "", inductionRequired: false }, rules);
  assert.deepEqual(on({ stage: "active" }), []); assert.deepEqual(on({ stage: "onboarding" }).map((c) => [c.rule, c.blocking]), [["onboarding", false]]);
  assert.match(on({ active: false, stage: "suspended" })[0].message, /suspended/); assert.match(on({ active: false, stage: "applicant" })[0].message, /applicant/); assert.ok(on({ active: false, stage: "left" })[0].blocking);
});
test("every rota rule explains itself", async () => {
  const { readFile } = await import("node:fs/promises"), found = new Set();
  for (const f of ["domain/shift-eligibility.ts", "domain/working-time.ts", "server/roster.ts"]) for (const m of (await readFile(new URL(`../src/${f}`, import.meta.url), "utf8")).matchAll(/(?:rule: |stop\(|warn\()"([a-z-]+)"/g)) found.add(m[1]);
  assert.ok(found.size > 18); for (const r of found) assert.ok(conflictHelp[r], `no help for ${r}`);
  assert.ok(helpFor("something-new").fix);
});
