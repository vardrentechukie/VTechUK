import assert from "node:assert/strict";
import { test } from "node:test";
import { codeFor, fromBase32, setupAddress, slotAt, slotOf, toBase32 } from "../src/domain/totp.ts";
import { passwordProblem } from "../src/domain/password.ts";
const rfc = Buffer.from("12345678901234567890");
test("codes match the published RFC 6238 examples", () => { for (const [s, code] of [[59, "287082"], [1111111109, "081804"], [1111111111, "050471"], [1234567890, "005924"], [2000000000, "279037"], [20000000000, "353130"]]) assert.equal(codeFor(rfc, slotAt(s * 1000)), code); });
test("a clock may be 30 seconds out, no more, and a used code or an older one is refused", () => {
  const now = 1_800_000_015_000, slot = slotAt(now); for (const d of [-1, 0, 1]) assert.equal(slotOf(rfc, codeFor(rfc, slot + d), now), slot + d); for (const d of [-2, 2]) assert.equal(slotOf(rfc, codeFor(rfc, slot + d), now), null);
  assert.equal(slotOf(rfc, codeFor(rfc, slot), now, slot), null); assert.equal(slotOf(rfc, codeFor(rfc, slot - 1), now, slot), null); assert.equal(slotOf(rfc, codeFor(rfc, slot + 1), now, slot), slot + 1); for (const bad of ["", "12345", "1234567", "abcdef", "１２３４５６"]) assert.equal(slotOf(rfc, bad, now), null);
});
test("keys survive being written out for an app", () => { assert.equal(toBase32(rfc), "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"); for (let n = 1; n < 40; n += 1) { const b = Buffer.from(Array.from({ length: n }, (_, i) => (i * 37 + n) & 255)); assert.deepEqual(fromBase32(toBase32(b)), b); } assert.match(setupAddress("ABC", "a b@c.example"), /Vardren%3Aa%20b%40c\.example\?secret=ABC&issuer=Vardren/); });
test("passwords: long is enough, and the obvious ones are refused", () => {
  for (const p of ["copper-lantern-fjord", "correct horse battery", "Ruth likes seven boats", "日本語のとても長い合言葉です"]) assert.equal(passwordProblem(p, ["ruth@harbour.example", "Ruth Adeyemi"]), null, p);
  for (const p of ["short", "aaaaaaaaaaaaa", "123456789012", "Password12345", "qwertyuiopas1", "ruth.adeyemi1", "Vardren2026!!", "harbourharbour", " copper-lantern-fjord", "x".repeat(129)]) assert.ok(passwordProblem(p, ["ruth@harbour.example", "Ruth Adeyemi"]), p);
});
