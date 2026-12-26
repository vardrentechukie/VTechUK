import test from "node:test";
import assert from "node:assert/strict";
import { answerBy, breachDuties, longestBy, monthsAfter, removable } from "../src/domain/privacy.ts";
import { isPushService } from "../src/domain/push.ts";
import { privacyNotice, processing, terms } from "../src/domain/legal.ts";
import { safeNext } from "../src/lib/safe-next.ts";
test("a month is the same date in the next month, or its last day", () => {
  assert.equal(monthsAfter("2026-12-26", 1), "2027-01-26"); assert.equal(monthsAfter("2027-01-31", 1), "2027-02-28"); assert.equal(monthsAfter("2028-01-31", 1), "2028-02-29"); assert.equal(answerBy("copy", "2026-08-31"), "2026-09-30"); assert.equal(answerBy("complaint", "2026-12-26"), "2027-01-25"); assert.equal(longestBy("2026-11-30"), "2027-02-28");
});
test("a breach says what is still to do, and turns late after 72 hours", () => {
  const b = { found_at: new Date("2026-12-26T10:00:00Z"), risk: "high", ico_on: null, told_on: null, closed_at: null }, at = (h) => new Date(+b.found_at + h * 3_600_000);
  assert.deepEqual(breachDuties(b, at(71)).map((x) => x.late), [false, false]); assert.ok(breachDuties(b, at(73)).every((x) => x.late)); assert.equal(breachDuties({ ...b, risk: "unlikely" }, at(99)).length, 0); assert.equal(breachDuties({ ...b, risk: "unknown" }, at(1)).length, 1); assert.equal(breachDuties({ ...b, ico_on: at(1), told_on: "2026-12-26" }, at(2)).length, 0);
});
test("phone alerts only ever go to the four services that carry them", () => {
  for (const x of ["https://fcm.googleapis.com/fcm/send/abc", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://web.push.apple.com/Q", "https://wns2-ln2p.notify.windows.com/w/?token=x"]) assert.ok(isPushService(x), x);
  for (const x of ["http://fcm.googleapis.com/x", "https://169.254.169.254/latest", "https://metadata.google.internal/", "https://fcm.googleapis.com.evil.example/x", "https://evil.example/fcm.googleapis.com", "https://fcm.googleapis.com:8443/x", "https://a@fcm.googleapis.com/x", "https://xpush.apple.com/x", "nonsense"]) assert.ok(!isPushService(x), x);
});
test("signing in never sends anyone to another site", () => {
  const go = (x) => safeNext(x, "/home", "https://app.example");
  assert.equal(go("/office/people?x=1#y"), "/office/people?x=1#y"); for (const x of ["", "//evil.example", "/\\evil.example", "/\t/evil.example", "/\n/evil.example", "https://evil.example", "javascript:alert(1)", "/..//evil.example"]) assert.equal(go(x), "/home", JSON.stringify(x));
});
test("words to take out are tidied, and each is only there once", () => assert.deepEqual(removable(" Jo Smith \n\nJo Smith\n07700 900123"), ["Jo Smith", "07700 900123"]));
test("the public pages name the owner, leave nothing to fill in, and only mention an ICO number that exists", () => {
  const c = { owner_name: "Sam Example", trading_name: "Vardren", address: "1 High Street\nTown\nAB1 2CD", privacy_email: "privacy@example.co.uk", support_email: "", ico_number: "", law: "Scotland", vat_number: "", approved_at: new Date("2026-12-26T12:00:00Z") };
  for (const of of [privacyNotice, terms, processing]) { const t = JSON.stringify(of(c)); assert.match(t, /Sam Example, trading as Vardren/); assert.doesNotMatch(t, /\[[a-z£0-9]|undefined|null|company number/i); } assert.match(JSON.stringify(terms(c)), /not registered for VAT/); assert.match(JSON.stringify(terms(c)), /law of Scotland/); assert.doesNotMatch(JSON.stringify(privacyNotice(c)), /registration is/); assert.match(JSON.stringify(privacyNotice({ ...c, ico_number: "ZA123456" })), /ZA123456/);
});
