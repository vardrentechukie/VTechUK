import test from "node:test";
import assert from "node:assert/strict";
import { detailLines, incidentDetails, incidentTime, worth } from "../src/domain/incident.ts";
import { createRecordInput } from "../src/domain/record-input.ts";
const base = { kind: "theft" }, parse = (x) => incidentDetails.parse({ ...base, ...x });

test("an incident needs only its kind, and everything else has a sensible empty value", () => {
  const d = parse({}); assert.deepEqual([d.people, d.vehicles, d.items, d.flags, d.actions, d.place], [[], [], [], [], [], ""]); assert.throws(() => incidentDetails.parse({ kind: "gossip" }));
});
test("people, vehicles and items must say something, and lists cannot be endless", () => {
  assert.throws(() => parse({ people: [{ role: "suspect" }] })); assert.throws(() => parse({ people: [{ role: "witness", contact: "07" }] })); assert.throws(() => parse({ vehicles: [{ note: "Left" }] })); assert.throws(() => parse({ items: [{ name: " " }] }));
  assert.throws(() => parse({ items: [{ name: "x", pence: -1 }] })); assert.throws(() => parse({ people: Array(21).fill({ role: "suspect", name: "A" }) })); assert.equal(parse({ vehicles: [{ plate: " ab12  cde " }] }).vehicles[0].plate, "AB12 CDE");
});
test("value counts quantity, keeps taken and recovered apart, and says when nothing is known", () => {
  const { items } = parse({ items: [{ name: "Whisky", quantity: 3, pence: 2499 }, { name: "Bag" }, { name: "Gin", pence: 1000, outcome: "recovered" }] });
  assert.equal(worth(items, "taken"), 7497); assert.equal(worth(items, "recovered"), 1000); assert.equal(worth(items, "damaged"), null);
});
test("documents list every part that was filled in, and nothing that was not", () => {
  const lines = detailLines(parse({ place: "Aisle 4", people: [{ role: "suspect", clothing: "Red hoodie", known: true }], vehicles: [{ plate: "AB12 CDE" }], items: [{ name: "Whisky", quantity: 3, pence: 2499 }], actions: ["police"], policeRef: "CAD 1" }));
  assert.deepEqual(lines, ["Kind: Theft", "Exact place: Aisle 4", "Suspect: Name not known. Red hoodie. Seen before", "Vehicle: AB12 CDE", "Taken: 3 x Whisky, £24.99 each", "Action taken: Police called", "Police reference: CAD 1"]); assert.deepEqual(detailLines(parse({})), ["Kind: Theft"]);
});
test("a time in the future or over a month ago is refused, not quietly moved", () => {
  const now = new Date("2026-12-25T16:00:00Z"), at = (h) => incidentTime(new Date(+now + h * 3_600_000).toISOString(), now);
  assert.equal(+at(-5), +now - 5 * 3_600_000); assert.equal(+at(-24 * 10), +now - 240 * 3_600_000); assert.equal(at(1), null); assert.equal(at(-24 * 40), null); assert.equal(+at(0.05), +now, "a phone clock a little fast"); assert.equal(+incidentTime(undefined, now), +now);
});
test("reports written before incidents had parts are still accepted", () => { assert.equal(createRecordInput.parse({ id: "896164f8-e204-4d26-b32b-644f75ec7a3b", type: "incident", title: "Old style" }).details, undefined); });
