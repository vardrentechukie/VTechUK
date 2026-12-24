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
  const ruth = await ask("Ruth Adeyemi", [{ name: "find_records", args: {} }, { name: "who_is_working", args: {} }, { name: "expiring_compliance", args: { withinDays: 60 } }]);
  assert.equal(ruth.r.text, "Done"); assert.deepEqual(ruth.r.tools, ["find_records", "who_is_working", "expiring_compliance"]);
  assert.match(ruth.out, /Forced shutter/); assert.match(ruth.out, /Marcus B\./); assert.doesNotMatch(ruth.out, /First aid given|Marcus Bell|Northfield/);
  const officer = await ask("Ewa Kowalska", [{ name: "find_records", args: {} }, { name: "expiring_compliance", args: {} }]);
  assert.match(officer.out, /Substation walk/); assert.doesNotMatch(officer.out, /Forced shutter|SIA/);
  const odd = await ask("Ruth Adeyemi", [{ name: "delete_everything", args: {} }, { name: "constructor", args: {} }, { name: "find_records", args: { status: "nonsense" } }]);
  assert.equal(odd.out.match(/"error"/g).length, 3);
  // Links only for what the answer names, and only to things this person can open. Everything looked at is kept for the audit trail.
  const real = (JSON.parse(ruth.out)[0].response, ruth.out.match(/INC-\d{4}-\d{6}/)[0]), named = await runTheo(await principal("Ruth Adeyemi"), "q", [], (() => { let n = 0; return async () => ({ content: { role: "model", parts: [] }, calls: n++ ? [] : [{ name: "find_records", args: {} }], text: `See ${real} and INC-2026-000000` }); })());
  assert.deepEqual(named.sources.map((s) => s.label), [real]); assert.match(named.sources[0].href, /^\/office\/records\//); assert.ok(named.looked.length > 1);
  const loop = await runTheo(await principal("Ruth Adeyemi"), "q", [], async () => ({ content: { role: "model", parts: [] }, calls: [{ name: "find_records", args: {} }], text: "" })); assert.match(loop.text, /narrower/);
});
test("email: sent once, retried after a failure, carries no details, and is cleared once sent", { skip }, async () => {
  const { runJob } = await import("../../src/server/jobs.ts");
  Object.assign(process.env, { MAIL_FROM: "alerts@example.com", MAIL_IDENTITY: "mail@example.iam.gserviceaccount.com", PUBLIC_URL: "https://example.test" });
  const real = globalThis.fetch, sent = []; let answer = 500;
  globalThis.fetch = async (url, init) => {
    const reply = (x) => new Response(JSON.stringify(x), { status: 200 });
    if (String(url).includes("metadata.google")) return reply({ access_token: "own", expires_in: 3600 });
    if (String(url).includes(":signJwt")) { const c = JSON.parse(JSON.parse(init.body).payload); assert.equal(c.scope, "https://www.googleapis.com/auth/gmail.send"); assert.equal(c.sub, "alerts@example.com"); return reply({ signedJwt: "signed" }); }
    if (String(url).includes("oauth2.googleapis")) return reply({ access_token: "mail", expires_in: 3600 });
    assert.match(String(url), /^https:\/\/gmail\.googleapis\.com\/gmail\/v1\/users\/me\/messages\/send$/); assert.equal(init.headers.authorization, "Bearer mail");
    const raw = Buffer.from(JSON.parse(init.body).raw, "base64url").toString(), [head, body] = raw.split("\r\n\r\n"), mail = { to: /^To: (.+)$/m.exec(head)[1].trim(), head, text: Buffer.from(body, "base64").toString() }; if (mail.to.endsWith("@harbour.example")) sent.push(mail); return new Response("{}", { status: answer }); };
  try {
    await owner.query("delete from outbox");
    await owner.query("update records set status = 'active', due_at = now() - interval '1 minute', escalated_at = null where title = 'Substation walk, north fence'");
    await runJob("minute"); const first = sent.length; assert.ok(first >= 2);
    assert.doesNotMatch(JSON.stringify(sent), /Ewa|Substation|Eastgate/); assert.match(sent[0].text, /https:\/\/example\.test\/control/);
    await runJob("minute"); assert.equal(sent.length, first, "waits before trying again");
    answer = 200; await owner.query("update outbox set next_attempt_at = now()"); await runJob("minute"); assert.equal(sent.length, first * 2);
    await owner.query("update outbox set next_attempt_at = now()"); await runJob("minute"); assert.equal(sent.length, first * 2);
    const { rows } = await owner.query("select distinct status, payload::text as p from outbox where channel = 'email'"); assert.deepEqual(rows, [{ status: "sent", p: "{}" }]);
  } finally { globalThis.fetch = real; }
});
test("email headers cannot be added to, and names outside plain English survive", { skip }, async () => {
  const { message, header } = await import("../../src/server/mail.ts");
  const m = message("a@example.com", "b@example.com", "Hello\r\nBcc: everyone@example.com", "Text"); assert.equal(m.split("\r\n\r\n")[0].split("\r\n").filter((l) => /^bcc:/i.test(l)).length, 0);
  for (const to of ["b@example.com, c@example.com", "b@example.com\r\nBcc: c@example.com", "nobody"]) assert.throws(() => message("a@example.com", to, "x", "y"));
  const subject = "You have been added to Vardren by Si\u00f4n & Sons \u2014 Gwynedd"; assert.equal([...header(subject).matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)].map((x) => Buffer.from(x[1], "base64").toString()).join(""), subject);
});
