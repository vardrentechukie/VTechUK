import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { renderLetter } from "../src/domain/letter.ts";
const at = { home: "https://app.example", organisation: "Harbour & Sons" };

test("an email carries the logo, one button, the same words as plain text, and why it came", () => {
  const m = renderLetter({ subject: "Choose a password", heading: "Hello there", name: "Priya", text: "First.\n\nSecond.", facts: [["Account", "p@example.com"]], link: "https://app.example/login/new#t.abc", action: "Choose it", warning: "Not you?" }, at);
  assert.match(m.html, /src="https:\/\/app\.example\/brand\/vardren-email-logo\.png"[^>]*alt="Vardren"/); assert.ok(existsSync("public/brand/vardren-email-logo.png"));
  for (const s of ["Hello Priya,", "First.", "Second.", "p@example.com", "https://app.example/login/new#t.abc", "Choose it", "Not you?", "never ask you for your password"]) { assert.ok(m.html.includes(s), s); assert.ok(m.text.includes(s), s); }
  assert.match(m.html, /Harbour &amp; Sons/); assert.match(m.text, /Harbour & Sons/); assert.ok(m.html.length < 100_000, "Gmail cuts off longer ones");
});
test("names and wording typed by people cannot add anything to an email", () => {
  const bad = `<img src=x onerror=alert(1)>"'`, m = renderLetter({ subject: `${bad}\r\nBcc: x@example.com`, heading: bad, name: bad, text: bad, facts: [[bad, bad]], code: bad, action: bad, warning: bad, kind: bad, link: "https://app.example/a?b=1&c=2" }, { home: "https://app.example", organisation: bad });
  assert.doesNotMatch(m.html, /<img src=x/); assert.equal(m.html.match(/<img /g).length, 1); assert.doesNotMatch(m.subject, /[\r\n]/); assert.match(m.html, /b=1&amp;c=2/);
  for (const link of ["javascript:alert(1)", 'https://a.example/"onclick="x', ""]) assert.doesNotMatch(renderLetter({ subject: "x", text: "y", link }, at).html, /javascript:|onclick|If the button/);
});
test("one queued before emails had a design still goes out properly", () => {
  const m = renderLetter({ to: "a@example.com", subject: "A check-in is overdue", text: "Open Vardren.", link: "https://app.example/control", once: true }, at);
  assert.match(m.html, /<h1[^>]*>A check-in is overdue</); assert.match(m.html, />Open Vardren</);
});
test("a guest is not told that they have an account", () => { const m = renderLetter({ subject: "Your code is 123456", text: "Enter it.", code: "123456", link: "", guest: true }, at); assert.match(m.html, />123456</); assert.doesNotMatch(m.text, /because you have a Vardren account/); });
