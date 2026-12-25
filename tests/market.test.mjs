import test from "node:test";
import assert from "node:assert/strict";
import { parseCsv, readDate } from "../src/domain/csv-in.ts";
import { readStaff } from "../src/domain/staff-import.ts";
import { readChecks } from "../src/domain/licence-check.ts";
import { hundredths, lineTotal, stateOf, totals, xeroCsv } from "../src/domain/invoice.ts";
import { keepRules, readChoices } from "../src/domain/retention.ts";
import { privacyNotice, processing, terms } from "../src/domain/legal.ts";
import { legal, unfilled } from "../src/config/legal.ts";
import { helpTopics } from "../src/domain/help.ts";

test("spreadsheets: commas, tabs and semicolons, quotes, line breaks inside a cell, and UK dates", () => {
  assert.deepEqual(parseCsv('\uFEFFa,b\r\n"x, ""y""","1\n2"\r\n\r\n'), [["a", "b"], ['x, "y"', "1\n2"]]); assert.deepEqual(parseCsv("a\tb\n1,5\t2"), [["a", "b"], ["1,5", "2"]]); assert.deepEqual(parseCsv("a;b\n1;2"), [["a", "b"], ["1", "2"]]);
  assert.deepEqual(["03/02/2027", "3-2-27", "2027-02-03", "31/02/2027", "02/13/2027", "soon", ""].map(readDate), ["2027-02-03", "2027-02-03", "2027-02-03", null, null, null, null]);
});
test("staff list: reads other names for columns, and says exactly what is wrong and where", () => {
  const r = readStaff("First name,Surname,Work email,Role,Location,SIA badge number,Expiry,Shoe size\nAna,Silva,ANA@x.example,Guard,Dock; Mill,1234 5678 9012 3456,31/08/2028,6\nBo,Lee,bo@x,Admin,,1.23457E+15,,9\nCy,Oh,ana@x.example,Pilot,,1234567890123456,01/01/2029,");
  assert.equal(r.problem, null); assert.deepEqual(r.ignored, ["Shoe size"]); const [a, b, c] = r.rows;
  assert.deepEqual(a.problems, []); assert.deepEqual([a.row.displayName, a.row.email, a.row.role, a.row.sites, a.row.licenceNumber, a.row.licenceExpires], ["Ana Silva", "ana@x.example", "officer", ["Dock", "Mill"], "1234567890123456", "2028-08-31"]);
  assert.match(b.problems.join(), /not an email.*Administrators are invited one at a time.*Format that column as text/); assert.match(c.problems.join(), /not Officer.*same email is on line 2.*same licence number is on line 2/s);
  assert.match(readStaff("Alex,alex@x.example").problem, /column names/); assert.match(readStaff(`Name,Email\n${"A,a@x.example\n".repeat(301)}`).problem, /up to 300/);
});
test("SIA list: only a clear answer counts", () => {
  const read = Object.fromEntries(readChecks("Ana Silva 1234 5678 9012 3456 Security Guarding Active 31/08/2028\nBo 1111222233334444 Inactive\nCy 2222-3333-4444-5555 Not active\n3333444455556666\nDoor Supervision\nActive\n4444555566667777\tActive (previously suspended)\n5555666677778888\nphone 01234567890123456789").map((x) => [x.number, x.result]));
  assert.deepEqual(read, { 1234567890123456: "active", 1111222233334444: "not-active", 2222333344445555: "not-active", 3333444455556666: "active", 4444555566667777: null, 5555666677778888: null });
  assert.equal(readChecks("1234567890123456 Active\n1234567890123456 Revoked")[0].result, null);
});
test("invoice sums: whole pence, lines add up to the total, and Xero gets the same figures", () => {
  assert.equal(hundredths(440), 733); const lines = [{ text: "Hours", quantity: 733, unit: "hours", pence: 1950 }, { text: "Discount", quantity: 100, unit: "each", pence: -1000, extra: true }];
  assert.deepEqual([lineTotal(lines[0]), totals(lines, 20)], [14294, { net: 13294, vat: 2659, total: 15953 }]); assert.deepEqual(totals([], 20), { net: 0, vat: 0, total: 0 });
  const csv = xeroCsv([{ number: "INV-0001", client: "=Evil Ltd", email: "", po: "", issued: "2027-01-02", due: "2027-02-01", vat: "20", lines }], "200"); assert.match(csv, /'=Evil Ltd,,INV-0001,,02\/01\/2027,01\/02\/2027,Hours,7\.33,19\.50,200,20% \(VAT on Income\),GBP/); assert.match(csv, /Discount,1,-10\.00/);
  assert.deepEqual([["issued", "2027-01-01"], ["issued", "2027-01-02"], ["paid", "2026-01-01"]].map(([status, due_on]) => stateOf({ status, due_on }, "2027-01-02")), ["late", "issued", "paid"]);
});
test("keeping: nothing is deleted unless a listed choice was made, and leavers' papers last two years", () => {
  assert.deepEqual(readChoices(undefined), {}); assert.deepEqual(readChoices({ records: 1, messages: "3", leavers: 12, other: 24 }), { messages: 3 }); assert.ok(Math.min(...keepRules.find((r) => r.id === "leavers").months) >= 24); assert.ok(Math.min(...keepRules.find((r) => r.id === "records").months) >= 12);
});
test("legal pages stay unpublished while the company behind them is not named", () => {
  assert.ok(legal === null || Object.values(legal).every((v) => v && !v.includes("["))); for (const f of [privacyNotice, terms, processing]) { const t = f(unfilled); assert.ok(t.sections.length > 5 && t.sections.every((s) => s.p.every((p) => p.length > 20))); }
  assert.equal(new Set(helpTopics.map((t) => t.id)).size, helpTopics.length);
});
