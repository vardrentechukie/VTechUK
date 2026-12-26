import test from "node:test";
import assert from "node:assert/strict";
import { incidentDetails, kindName, question, unanswered, whole, worthAdding } from "../src/domain/incident.ts";
import { connection, hseCheck, matches, ruleText, starterTypes } from "../src/domain/incident-rules.ts";
const parse = (x) => incidentDetails.parse({ kind: "theft", ...x }), rule = (x) => ({ kinds: [], type_ids: [], site_ids: [], flags: [], min_priority: "normal", ...x }), of = (x = {}, priority = "normal", site_id = "s1") => ({ priority, site_id, details: { kind: "theft", flags: [], typeId: null, ...x } });

test("a rule matches only when every part that is filled in does", () => {
  assert.ok(matches(rule(), of())); assert.ok(!matches(rule({ min_priority: "high" }), of())); assert.ok(matches(rule({ min_priority: "high" }), of({}, "critical")));
  assert.ok(matches(rule({ kinds: ["violence"], type_ids: ["t1"] }), of({ typeId: "t1" })), "a kind or a type is enough"); assert.ok(!matches(rule({ type_ids: ["t1"] }), of()));
  assert.ok(!matches(rule({ site_ids: ["s1"] }), of({}, "normal", null)), "no site never matches a site rule"); assert.ok(!matches(rule({ site_ids: ["s2"] }), of())); assert.ok(matches(rule({ flags: ["injured", "weapon"] }), of({ flags: ["weapon"] }))); assert.ok(!matches(rule({ flags: ["injured"], kinds: ["theft"] }), of()));
});
test("a rule reads as one plain sentence", () => {
  const names = { site: () => "Mill Lane", type: () => "Shop theft" };
  assert.equal(ruleText({ ...rule({ min_priority: "high", kinds: ["violence"], type_ids: ["x"], flags: ["injured"], site_ids: ["s"] }), after_minutes: 0 }, names).startsWith("As soon as it is sent: any serious or critical incident that is"), true); assert.equal(ruleText({ ...rule(), after_minutes: 1440 }, names), "Not reviewed after 1 day: any incident.");
});
test("the HSE is only raised for a real injury to someone working or a member of the public taken to hospital", () => {
  const hurt = (who, treatment) => parse({ flags: ["injured"], injuries: [{ who, what: "Broken wrist", treatment }] });
  assert.equal(hseCheck(parse({}), "2026-12-01"), null); assert.ok(hseCheck(hurt("officer", "hospital"), "2026-12-01")); assert.ok(hseCheck(hurt("public", "hospital"), "2026-12-01")); assert.equal(hseCheck(hurt("public", "firstaid"), "2026-12-01"), null);
  const c = hseCheck(hurt("staff", "hospital"), "2026-12-25"); assert.deepEqual([c.by, c.later], ["2027-01-04", "2027-01-09"], "ten and fifteen days, over the new year");
});
test("connections need something distinctive, never just ordinary clothes", () => {
  const at = new Date("2026-12-01T12:00:00Z"), seen = (x, site_id = "s1", d = 0) => ({ id: String(Math.random()), site_id, occurred_at: new Date(+at + d * 86_400_000), details: parse(x) }), who = (p) => ({ people: [{ role: "suspect", ...p }] });
  assert.ok(connection(seen({ vehicles: [{ plate: "AB12 CDE" }] }), seen({ vehicles: [{ plate: "ab12cde" }] }, "s2", 60)).score >= 4);
  assert.ok(connection(seen(who({ clothing: "Black jacket, blue jeans, white trainers" })), seen(who({ clothing: "Black jacket, blue jeans, white trainers" }))).score < 4, "half the street wears that");
  const c = connection(seen(who({ clothing: "Red hoodie", features: "Scorpion tattoo on neck", build: "Tall" })), seen(who({ features: "Neck tattoo of a scorpion", clothing: "red hoodie" }))); assert.ok(c.score >= 4, JSON.stringify(c)); assert.match(c.why.join(), /scorpion/);
  assert.equal(connection(seen({ people: [{ role: "victim", name: "Jo Smith" }] }), seen({ people: [{ role: "witness", name: "Jo Smith" }] })).score, 0, "victims and witnesses are never matched");
});
test("a report from before these parts existed still opens, and force and detention need a reason", () => {
  const w = whole({ kind: "theft", place: "", flags: [], people: [], vehicles: [], items: [], actions: [], policeRef: "" }); assert.deepEqual([w.injuries, w.force, w.held, w.answers, w.typeName, kindName(w)], [[], null, null, [], "", "Theft"]);
  assert.throws(() => parse({ force: { kinds: ["holding"], why: "" } })); assert.throws(() => parse({ force: { kinds: [], why: "He swung at a guard" } })); assert.throws(() => parse({ held: { why: "" } })); assert.throws(() => parse({ injuries: [{ who: "officer", what: "" }] })); assert.throws(() => parse({ at: { lat: 99, lng: 0, metres: 5 } }));
});
test("company questions: choices need options, and only required ones must be answered", () => {
  assert.throws(() => question.parse({ q: "Which door?", type: "choice", options: ["One"] })); const t = { questions: [{ q: "Which door?", type: "text", required: true, options: [] }, { q: "Anything else?", type: "text", required: false, options: [] }] };
  assert.equal(unanswered(t, []), "Which door?"); assert.equal(unanswered(t, [{ q: "Which door?", a: "  " }]), "Which door?"); assert.equal(unanswered(t, [{ q: "Which door?", a: "North" }]), null); assert.equal(unanswered(null, []), null);
});
test("the common types are all valid, with different names", () => {
  assert.equal(new Set(starterTypes.map((s) => s.name)).size, starterTypes.length); for (const s of starterTypes) for (const [q, t, required] of s.questions ?? []) question.parse({ q, type: Array.isArray(t) ? "choice" : t, options: Array.isArray(t) ? t : [], required });
});
test("advice says what a reviewer would ask for, and stops when it is there", () => {
  assert.ok(worthAdding(parse({}), "Theft.", 0).length > 2);
  assert.deepEqual(worthAdding(parse({ items: [{ name: "Whisky" }], people: [{ role: "suspect", clothing: "Red hoodie" }] }), "A man in a red hoodie took three bottles of whisky from aisle 4 and left by the north door without paying.", 0), []);
});
