// The workforce passport and vetting case: pure rules, no database.
import assert from "node:assert/strict";
import test from "node:test";
import { passport, siteSentence } from "../src/domain/passport.ts";
import { notesFor, paperConflicts } from "../src/domain/shift-eligibility.ts";
import { findIssues, guessTemplate, suggestedTemplates, vettingCase, vettingSteps } from "../src/domain/vetting.ts";

const today = "2027-01-10", rules = { permanentPresence: false, people: true, compliance: true, minRestHours: 11, maxShiftHours: 13, recheckDays: 30 };
const item = (kind, title, x = {}) => ({ kind, title, status: "valid", data: {}, siteId: null, expires: null, ...x });
const guardT = { id: "t1", name: "Security guard", licenceType: "SIA Security Guarding", referencesNeeded: 2, historyYears: 5, addressYears: 5, documents: ["Identity document"], training: [], conditional: true, recheckMonths: 12, approval: "one" };
const site = (x = {}) => ({ id: "s1", name: "Fenner Plant", licenceType: "SIA Security Guarding", inductionRequired: false, ...x });
const good = [item("right-to-work", "Original document"), item("licence", "SIA Security Guarding", { expires: "2029-01-01" }), item("screening", "BS 7858", { status: "cleared", expires: "2028-01-01" })];
const facts = (x = {}) => ({ name: "Marcus Bell", stage: "active", active: true, guards: true, items: good, references: [{ status: "received" }, { status: "checked" }], openExceptions: [], template: guardT, sites: [site()], ...x });

test("ready to deploy when everything is in date, and the role shows as eligible", () => {
  const p = passport(facts(), today, rules, [guardT]);
  assert.equal(p.status, "ready"); assert.deepEqual(p.eligibleRoles, ["Security guard"]); assert.equal(p.deployment, "cleared"); assert.equal(p.sites[0].tone, "good");
});
test("blocked: no right to work, an expired licence, or refused screening", () => {
  assert.equal(passport(facts({ items: good.filter((i) => i.kind !== "right-to-work") }), today, rules).status, "blocked");
  const p = passport(facts({ items: [good[0], item("licence", "SIA Security Guarding", { expires: "2026-12-01" }), good[2]] }), today, rules, [guardT]);
  assert.equal(p.status, "blocked"); assert.match(p.summary, /run out/); assert.deepEqual(p.eligibleRoles, []); assert.equal(p.sites[0].tone, "bad");
  assert.equal(passport(facts({ items: [...good.slice(0, 2), item("screening", "BS 7858", { status: "refused" })] }), today, rules).status, "blocked");
});
test("the wrong licence for the role blocks, and says which one is needed", () => {
  const p = passport(facts({ items: [good[0], item("licence", "SIA CCTV", { expires: "2029-01-01" }), good[2]] }), today, rules, [guardT]);
  assert.equal(p.status, "blocked"); assert.ok(p.reasons.some((r) => /needs security guarding work: security guarding needs a Security Guarding licence or one that covers it/.test(r.text)));
});
test("expiring soon, restricted and conditional, in that order of telling", () => {
  assert.equal(passport(facts({ items: [good[0], item("licence", "SIA Security Guarding", { expires: "2027-01-25" }), good[2]] }), today, rules).status, "expiring");
  const r = passport(facts({ items: [...good, item("restriction", "Must work with a supervisor", { status: "active", data: { type: "Must work with a supervisor" } })] }), today, rules);
  assert.equal(r.status, "restricted"); assert.deepEqual(r.restrictions, ["Must work with a supervisor"]); assert.equal(r.sites[0].tone, "cond");
  const c = passport(facts({ items: [...good.slice(0, 2), item("screening", "BS 7858", { status: "conditional", expires: "2027-02-10", data: { conditions: "Works with a supervisor" } })] }), today, rules);
  assert.equal(c.deployment, "conditional"); assert.equal(c.status, "pending");
});
test("open exceptions put someone under review, and references still to come keep them pending", () => {
  assert.equal(passport(facts({ openExceptions: [{ severity: "high" }] }), today, rules).status, "review");
  assert.equal(passport(facts({ items: [...good.slice(0, 2), item("screening", "BS 7858", { status: "open" })], references: [] }), today, rules).status, "pending");
});
test("site rules: vulnerable sites, keys, lone working, required training, and no conditional deployment", () => {
  const banned = (type, s) => paperConflicts({ items: [...good, item("restriction", type, { status: "active", data: { type } })] }, "s1", site(s), today, today, rules).some((c) => c.blocking && c.rule === "restriction");
  assert.equal(banned("Cannot work at vulnerable-client sites", { vulnerable: true }), true); assert.equal(banned("Cannot work at vulnerable-client sites", {}), false);
  assert.equal(banned("Cannot hold keys", { keyholding: true }), true); assert.equal(banned("Cannot work alone", { loneWorking: true }), true);
  assert.equal(banned("Non-security duties only", {}), true); assert.equal(banned("Non-security duties only", { licenceType: "none" }), false);
  assert.ok(paperConflicts({ items: good }, "s1", site({ requiredTraining: ["First aid at work"] }), today, today, rules).some((c) => c.rule === "qualification"));
  const cond = [...good.slice(0, 2), item("screening", "BS 7858", { status: "conditional", expires: "2027-02-10" })];
  assert.equal(paperConflicts({ items: cond }, "s1", site({ noConditional: true }), today, today, rules).some((c) => c.rule === "conditional" && c.blocking), true);
  assert.equal(paperConflicts({ items: cond }, "s1", site(), today, today, rules).some((c) => c.blocking), false);
  assert.ok(notesFor({ items: cond }, "s1", site(), today, rules).some((n) => n.tone === "blue"));
});
test("a non-licensable site needs no SIA licence", () => {
  assert.equal(paperConflicts({ items: [good[0]] }, "s1", site({ licenceType: "none" }), today, today, rules).some((c) => c.rule === "licence"), false);
});
test("the site sentence reads plainly", () => {
  assert.equal(siteSentence("Site A", { id: "a", name: "Site A", tone: "bad", why: "Their SIA licence is not checked." }), "Not deployable to Site A: their SIA licence is not checked.");
});

test("the vetting case finishes steps from the records, and lets a person finish only the ones records cannot see", () => {
  const base = { createdOn: "2026-12-01", template: guardT, items: [], references: [], files: [], addresses: [], employment: [], screeningStarted: null, historyFrom: null, openExceptions: 0, approvals: [], manual: {} };
  const c = vettingCase(base, today);
  assert.equal(c.length, vettingSteps.length); assert.equal(c.find((s) => s.id === "application").state, "done"); assert.equal(c.find((s) => s.id === "right-to-work").state, "todo");
  const by = vettingCase({ ...base, manual: { identity: { state: "done", owner: null, ownerName: null, dueOn: null, delay: "", note: "Passport seen", doneAt: null, doneBy: null }, "right-to-work": { state: "done", owner: null, ownerName: null, dueOn: "2027-01-01", delay: "", note: "", doneAt: null, doneBy: null } } }, today);
  assert.equal(by.find((s) => s.id === "identity").state, "done"); assert.equal(by.find((s) => s.id === "right-to-work").state, "todo", "the records decide right to work"); assert.equal(by.find((s) => s.id === "right-to-work").late, true);
  assert.equal(vettingCase({ ...base, template: { ...guardT, approval: "two" }, approvals: ["Priya Nair"] }, today).find((s) => s.id === "approval").state, "waiting");
});
test("issues are pointed out, never decided: gaps, referee problems, duplicates and expired papers", () => {
  const found = findIssues({ name: "Marcus Bell", email: "marcus@example.com", phone: "07700 900123", legalName: "Marcus J Bell", today, template: guardT,
    employment: [{ from: "2022-01-01", to: "2024-06-30", activity: "Employment", detail: "Northgate Security" }, { from: "2024-10-01", to: "2027-01-01", activity: "Employment", detail: "Harbour Guarding" }],
    employmentWindow: { from: "2022-01-01", to: "2027-01-01" }, addresses: [],
    references: [{ id: "r1", status: "requested", data: { referee: "Sue Bell", email: "sue@gmail.com", organisation: "Harbour Guarding" } }, { id: "r2", status: "received", data: { referee: "Tom", email: "marcus@example.com", answer: { knewThem: "No" } } }],
    items: [item("licence", "SIA Security Guarding", { expires: "2026-12-01" })], files: [{ docType: "Identity document", status: "rejected" }, { docType: "Identity document", status: "rejected" }],
    others: [{ id: "p2", name: "M Bell", email: "MARCUS@example.com", phone: "" }] });
  const codes = found.map((f) => f.code);
  for (const c of ["employment-gap", "name-mismatch", "expired-evidence", "duplicate", "rejected-again", "referee-relative", "referee-freemail", "referee-self", "referee-denied", "reference-missing"]) assert.ok(codes.includes(c), c);
  assert.ok(found.every((f) => f.recommended && !/reject/i.test(f.recommended)), "never recommends rejecting anyone");
  assert.equal(new Set(found.map((f) => f.fingerprint)).size, found.length, "fingerprints are unique");
});
test("templates: thirteen roles, none claims a standard, and job titles are matched", () => {
  assert.equal(suggestedTemplates.length, 13); assert.ok(suggestedTemplates.every((t) => !/certif|BS ?7858/i.test(t.name)));
  const list = suggestedTemplates.map((t, i) => ({ id: String(i), name: t.name }));
  assert.equal(guessTemplate("Door Supervisor", list)?.name, "Door supervisor"); assert.equal(guessTemplate("Night static guard", list)?.name, "Security guard"); assert.equal(guessTemplate("Cleaner", list)?.name, "Cleaning operative"); assert.equal(guessTemplate("", list), null);
  assert.equal(guessTemplate("Alarm response officer", list)?.name, "Keyholding and alarm response officer"); assert.equal(guessTemplate("CVIT crew", list)?.name, "Cash and valuables in transit crew"); assert.equal(guessTemplate("Event steward", list)?.name, "Event steward");
});

test("passport: coverage, not names: a door supervisor fits a guarding role, and the SIA panel says what they can do", () => {
  const p = passport(facts({ items: [good[0], item("licence", "SIA Door Supervision", { expires: "2029-01-01" }), good[2]] }), today, rules, [guardT]);
  assert.notEqual(p.status, "blocked"); assert.deepEqual(p.eligibleRoles, ["Security guard"]); assert.equal(p.sites[0].tone !== "bad", true);
  assert.ok(p.sia.canDo.some((c) => c.activity === "security_guarding" && c.by === "SIA Door Supervision"));
  assert.ok(p.sia.cannotDo.includes("close_protection"));
});
test("rota: in-house guarding needs no licence; in-house door work still does", () => {
  const f = { items: [good[0], good[2]] };
  assert.ok(!paperConflicts(f, "s1", site({ inHouse: true }), today, today, rules).some((c) => c.rule === "licence"));
  assert.ok(paperConflicts(f, "s1", site({ inHouse: true, licenceType: "door_supervision" }), today, today, rules).some((c) => c.rule === "licence" && c.blocking));
  assert.ok(paperConflicts({ items: [good[0], good[2], item("licence", "SIA Close Protection", { expires: "2029-01-01" })] }, "s1", site({ licenceType: "door_supervision" }), today, today, rules).every((c) => c.rule !== "licence"));
});
