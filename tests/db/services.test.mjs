// Theo and the outbox, with stand-ins for Google's model and the email provider. Needs the same seeded, disposable database as isolation.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { capabilitiesFor } from "../../src/domain/access.ts";
const skip = process.env.TEST_APP_URL && process.env.TEST_OWNER_URL ? false : "set TEST_APP_URL and TEST_OWNER_URL";
if (!skip) await import("./loader.mjs");
let owner, org;
const principal = async (name) => {
  const p = (await owner.query("select * from people where display_name = $1", [name])).rows[0], caps = capabilitiesFor(p.role, p.capabilities);
  const siteIds = p.role === "administrator" ? (await owner.query("select id from sites")).rows.map((s) => s.id) : p.site_ids;
  return { id: p.id, organisationId: org, role: p.role, siteIds, can: (c) => caps.has(c), has: () => true };
};
test.before(async () => { if (skip) return; process.env.DATABASE_URL = process.env.TEST_APP_URL; owner = new pg.Client({ connectionString: process.env.TEST_OWNER_URL }); await owner.connect(); org = (await owner.query("select id from organisations where slug = 'harbour'")).rows[0].id; await owner.query("select set_config('app.org_id', $1, false)", [org]); });
test.after(async () => { await owner?.end(); if (!skip) for (const p of Object.values(globalThis.vardrenPools ?? {})) await p.end(); });

test("Theo's lookups return what the person can see, and nothing medical", { skip }, async () => {
  const { runTheo } = await import("../../src/server/theo.ts");
  const results = [];
  const script = (calls) => { let turn = 0; return async ({ contents }) => { const last = contents.at(-1).parts.filter((x) => x.functionResponse); if (last.length) results.push(...last.map((x) => x.functionResponse)); turn += 1; return turn === 1 ? { content: { role: "model", parts: [] }, calls, text: "" } : { content: { role: "model", parts: [] }, calls: [], text: "Done" }; }; };
  const ask = async (who, calls) => { results.length = 0; const r = await runTheo(await principal(who), "q", [], script(calls)); return { r, out: JSON.stringify(results) }; };
  const ruth = await ask("Ruth Adeyemi", [{ name: "find_records", args: { text: "Forced shutter" } }, { name: "who_is_working", args: {} }, { name: "expiring_compliance", args: { withinDays: 60 } }]);
  assert.equal(ruth.r.text, "Done"); assert.deepEqual(ruth.r.tools, ["find_records", "who_is_working", "expiring_compliance"]);
  assert.match(ruth.out, /Forced shutter/); assert.match(ruth.out, /Marcus B\./); assert.doesNotMatch(ruth.out, /First aid given|Marcus Bell|Northfield/);
  const officer = await ask("Ewa Kowalska", [{ name: "find_records", args: {} }, { name: "expiring_compliance", args: {} }]);
  assert.match(officer.out, /Substation walk/); assert.doesNotMatch(officer.out, /Forced shutter|SIA/);
  const odd = await ask("Ruth Adeyemi", [{ name: "delete_everything", args: {} }, { name: "constructor", args: {} }, { name: "find_records", args: { status: "nonsense" } }]);
  assert.equal(odd.out.match(/"error"/g).length, 3);
  // Links only for what the answer names, and only to things this person can open. Everything looked at is kept for the audit trail.
  const any = await ask("Ruth Adeyemi", [{ name: "find_records", args: {} }]), real = any.out.match(/INC-\d{4}-\d{6}/)[0], named = await runTheo(await principal("Ruth Adeyemi"), "q", [], (() => { let n = 0; return async () => ({ content: { role: "model", parts: [] }, calls: n++ ? [] : [{ name: "find_records", args: {} }], text: `See ${real} and INC-2026-000000` }); })());
  assert.deepEqual(named.sources.map((s) => s.label), [real]); assert.match(named.sources[0].href, /^\/office\/records\//); assert.ok(named.looked.length > 1);
  const loop = await runTheo(await principal("Ruth Adeyemi"), "q", [], async () => ({ content: { role: "model", parts: [] }, calls: [{ name: "find_records", args: {} }], text: "" })); assert.match(loop.text, /narrower/);
});
test("email: sent once, retried after a failure, carries no details, and is cleared once sent", { skip }, async () => {
  const { runJob } = await import("../../src/server/jobs.ts");
  Object.assign(process.env, { MAIL_FROM: "alerts@example.com", RESEND_API_KEY: "re_test", PUBLIC_URL: "https://example.test" });
  const real = globalThis.fetch, sent = []; let answer = 500;
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), "https://api.resend.com/emails"); assert.equal(init.headers.authorization, "Bearer re_test");
    const mail = JSON.parse(init.body); assert.equal(mail.from, "Vardren <alerts@example.com>"); assert.equal(mail.to.length, 1); if (mail.to[0].endsWith("@harbour.example")) sent.push(mail); return new Response("{}", { status: answer }); };
  try {
    await owner.query("delete from outbox");
    await owner.query("update records set status = 'active', due_at = now() - interval '1 minute', escalated_at = null where title = 'Substation walk, north fence'");
    await runJob("minute"); const first = sent.length; assert.ok(first >= 2);
    assert.doesNotMatch(JSON.stringify(sent), /Ewa|Substation|Eastgate/); assert.match(sent[0].text, /https:\/\/example\.test\/control/);
    for (const m of sent) { assert.match(m.html, /src="https:\/\/example\.test\/brand\/vardren-email-logo\.png"/); assert.match(m.html, /href="https:\/\/example\.test\//); assert.match(m.html, /Harbour/); assert.match(m.text, /Harbour/); }
    await runJob("minute"); assert.equal(sent.length, first, "waits before trying again");
    answer = 200; await owner.query("update outbox set next_attempt_at = now()"); await runJob("minute"); assert.equal(sent.length, first * 2);
    await owner.query("update outbox set next_attempt_at = now()"); await runJob("minute"); assert.equal(sent.length, first * 2);
    const { rows } = await owner.query("select distinct status, payload::text as p from outbox where channel = 'email'"); assert.deepEqual(rows, [{ status: "sent", p: "{}" }]);
  } finally { globalThis.fetch = real; }
});
test("email goes to one plain address only, and never without a key", { skip }, async () => {
  const { sendMail } = await import("../../src/server/mail.ts"); const real = globalThis.fetch; let calls = 0; globalThis.fetch = async () => { calls++; return new Response("{}"); };
  try {
    Object.assign(process.env, { MAIL_FROM: "alerts@example.com", RESEND_API_KEY: "re_test" });
    for (const to of ["b@example.com, c@example.com", "b@example.com\r\nBcc: c@example.com", "nobody"]) await assert.rejects(sendMail(to, "x", "y"), /one email address/);
    process.env.RESEND_API_KEY = "not-set"; await assert.rejects(sendMail("b@example.com", "x", "y"), /not configured/); assert.equal(calls, 0);
  } finally { globalThis.fetch = real; }
});
