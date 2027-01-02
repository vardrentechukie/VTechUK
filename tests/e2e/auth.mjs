// Vardren's own sign-in, over HTTP and with real passwords and codes. Needs the development server with REQUIRE_MFA=1 and OWNER_DATABASE_URL.
import assert from "node:assert/strict";
import pg from "pg";
import { codeFor, fromBase32, slotAt } from "../../src/domain/totp.ts";
import { as, base, finish, login, no, ok, step } from "./roles.mjs";
const db = new pg.Client({ connectionString: process.env.OWNER_DATABASE_URL }); await db.connect();
const one = async (sql, p = []) => (await db.query(sql, p)).rows[0], n = async (sql, p) => (await one(`select count(*)::int as n from ${sql}`, p)).n, into = (id) => db.query("select set_config('app.org_id', $1, false)", [id]);
const harbour = (await one("select id from organisations where slug = 'harbour'")).id, north = (await one("select id from organisations where slug = 'northfield'")).id; await into(harbour);
const send = async (path, body, headers = {}) => { await db.query("delete from rate_limits"); const r = await fetch(`${base}/api/session${path}`, { method: "POST", headers: { "content-type": "application/json", origin: base, "user-agent": "Mozilla/5.0 (iPhone) Safari/604.1", ...headers }, body: JSON.stringify(body) }); return { status: r.status, data: await r.json().catch(() => null), cookie: r.headers.get("set-cookie")?.split(";")[0], rules: r.headers.get("set-cookie") ?? "" }; };
const enter = (email, password, org = "harbour") => send("", { org, email, password });
const link = async (who) => { const l = (await one("select payload->>'link' as l from outbox where payload->>'to' = $1 and payload->>'link' like '%/login/new#%' order by id desc limit 1", [who])).l; return l.split("#")[1]; };
const ask = async (email, org = "harbour") => { ok(await send("/reset", { org, email })); };
const now = () => slotAt(Date.now()), at = (secret, off = 0) => codeFor(fromBase32(secret), now() + off);
/** Lets a used code be followed by another without waiting 30 seconds. */
const rewind = (email) => db.query("update logins set totp_step = 0 where person_id = (select id from people where email = $1)", [email]);
const ruth = "ruth@harbour.example", marcus = "marcus@harbour.example", good = "copper-lantern-fjord", better = "seven quiet harbours";
let secret, codes, ruthIn, marcusSecret;
/** Marcus has an app too now, so his sign-in takes a code. */
const marcusIn = async () => { await db.query("update logins set totp_step = 0, code_failed = 0 where person_id = (select id from people where email = $1)", [marcus]); return as((await send("/code", { token: ok(await enter(marcus, good)).token, code: at(marcusSecret) })).cookie); };

await step("choosing a password from an emailed link: it works once, and weak or guessable ones are refused", async () => {
  no(await enter(ruth, good), 401); await db.query("delete from outbox"); await ask(ruth); const t = await link(ruth);
  for (const [password, why] of [["short", /12 characters/], ["aaaaaaaaaaaa", /repetitive/], ["password1234", /attacker/], ["ruth.harbour1", /name, email/], [" copper-lantern-fjord", /space/], ["x1".repeat(80), /128/]]) no(await send("/password", { token: t, password }), 400, why);
  assert.equal(await n("logins where password_hash is not null"), 0); ok(await send("/password", { token: t, password: good })); no(await send("/password", { token: t, password: better }), 410);
  await ask(marcus); ok(await send("/password", { token: await link(marcus), password: good }));
  for (const table of ["logins", "sessions", "sign_in_steps", "audit_events"]) assert.equal(await n(`${table} x where x::text ilike '%copper-lantern%' or x::text like '%' || $1 || '%'`, [t.split(".")[1]]), 0, table);
});
await step("asking for a link says the same for people who are not there, and an older link dies when a newer one is used", async () => {
  const same = []; for (const [org, email] of [["harbour", "nobody@harbour.example"], ["nowhere", ruth], ["harbour", marcus]]) same.push(await send("/reset", { org, email })); assert.equal(new Set(same.map((r) => `${r.status} ${JSON.stringify(r.data)}`)).size, 1);
  const first = await link(marcus); await ask(marcus); const second = await link(marcus); assert.notEqual(first, second); ok(await send("/password", { token: second, password: good })); no(await send("/password", { token: first, password: better }), 410);
  await ask(marcus); await db.query("update sign_in_steps set expires_at = now() - interval '1 second'"); no(await send("/password", { token: await link(marcus), password: better }), 410);
});
await step("nobody gets in without a second step, officers included: each is taken through setting up an app", async () => {
  const r = ok(await enter(ruth, good)); assert.equal(r.step, "enrol"); assert.equal((await enter(ruth, good)).cookie, undefined); secret = r.secret; assert.match(r.address, /^otpauth:\/\/totp\/Vardren/);
  no(await send("/code", { token: r.token, code: "000000" }), 401, /not right/); const done = await send("/code", { token: r.token, code: at(secret) }); codes = ok(done).recovery; assert.equal(codes.length, 10); assert.equal(new Set(codes).size, 10); assert.equal(done.data.home, "/office"); assert.equal(done.data.cookie, undefined);
  assert.match(done.rules, /HttpOnly/i); assert.match(done.rules, /SameSite=lax/i); ruthIn = as(done.cookie); assert.equal((await ruthIn.get("/office")).status, 200); const o = ok(await enter(marcus, good)); assert.equal(o.step, "enrol", "officers set up a second step too"); marcusSecret = o.secret; assert.equal(o.cookie, undefined); const officer = await send("/code", { token: o.token, code: at(o.secret) }); assert.equal(ok(officer).home, "/field"); assert.equal((await as(officer.cookie).get("/field")).status, 200);
  const row = JSON.stringify((await db.query("select * from logins")).rows); assert.ok(!row.includes(secret)); for (const c of codes) assert.ok(!row.includes(c.replaceAll("-", "")));
});
await step("a code works once, even when it is sent twenty times at the same moment", async () => {
  await rewind(ruth); const a = []; for (let i = 0; i < 20; i += 1) a.push(await enter(ruth, good)); const code = at(secret), t = a.map((x) => ok(x).token); assert.ok(a.every((x) => x.data.step === "code" && !x.cookie));
  await db.query("delete from rate_limits"); const r = await Promise.all(t.map((token) => fetch(`${base}/api/session/code`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ token, code }) }).then((x) => x.status))); assert.equal(r.filter((x) => x === 200).length, 1, r.join()); assert.equal((await one("select code_locked_until > now() as l from logins where totp_on_at is not null and person_id = (select id from people where email = 'ruth@harbour.example')")).l, true, "nineteen wrong codes switch codes off");
  await db.query("update logins set code_locked_until = null, code_failed = 0");
});
await step("wrong codes: five to a sign-in, then ten in all switch codes off, and signing in again does not start the count afresh", async () => {
  await rewind(ruth); let last; for (let round = 0; round < 2; round += 1) { const t = ok(await enter(ruth, good)).token; for (let i = 0; i < 5; i += 1) no(await send("/code", { token: t, code: "000001" }), 401, /not right/); last = await send("/code", { token: t, code: at(secret) }); no(last, 401, /too long/); }
  const t = ok(await enter(ruth, good)).token; no(await send("/code", { token: t, code: at(secret) }), 429); assert.equal(await n("audit_events where action = 'mfa.locked'") >= 1, true); await db.query("update logins set code_locked_until = null, code_failed = 0");
  ok(await send("/code", { token: ok(await enter(ruth, good)).token, code: at(secret) }));
});
await step("a recovery code gets in once, and its owner is told", async () => {
  const code = codes[0].toLowerCase().replaceAll("-", " "); ok(await send("/code", { token: ok(await enter(ruth, good)).token, code })); no(await send("/code", { token: ok(await enter(ruth, good)).token, code }), 401); assert.ok(await n("outbox where payload->>'subject' like 'A recovery code%'")); await db.query("update logins set code_failed = 0");
});
await step("guessing a password locks the account for longer each time, says nothing about why, and the right one is refused until then", async () => {
  const wrong = await Promise.all(Array.from({ length: 12 }, (_, i) => enter(marcus, `wrong guess ${i} here`))); const nobody = await enter("nobody@harbour.example", good); assert.ok(wrong.every((r) => r.status === 401 && r.data.error === nobody.data.error)); const locked = await enter(marcus, good); assert.equal(locked.data.error, nobody.data.error);
  const l = await one("select failed, extract(epoch from locked_until - now())::int as s from logins where person_id = (select id from people where email = $1)", [marcus]); assert.equal(l.failed, 5, "guesses while locked are not even tried"); assert.ok(l.s > 30 && l.s <= 60);
  await db.query("update logins set locked_until = now() - interval '1 second'"); no(await enter(marcus, "another wrong one"), 401); assert.ok((await one("select extract(epoch from locked_until - now())::int as s from logins where failed = 6")).s > 90); await db.query("update logins set locked_until = null"); ok(await enter(marcus, good)); assert.equal(await n("logins where failed > 0"), 0);
});
await step("an account that is not there takes as long to refuse as one that is", async () => {
  const time = async (email) => { const all = []; for (let i = 0; i < 6; i += 1) { await db.query("update logins set failed = 0, locked_until = null"); const s = performance.now(); await enter(email, "wrong for everyone"); all.push(performance.now() - s); } return all.sort((a, b) => a - b)[2]; };
  const [there, not] = [await time(marcus), await time("nobody@harbour.example")]; assert.ok(Math.abs(there - not) < Math.max(there, not) * 0.5, `${there} ${not}`); await db.query("update logins set failed = 0, locked_until = null");
});
await step("cookies and steps cannot be bent: another organisation, a half-finished sign-in, made-up ones and other sites", async () => {
  const [org, key] = ruthIn.cookie.split("=")[1].split("."), visit = async (v) => (await as(`vardren_session=${v}`).get("/office")).status; assert.equal(org, harbour);
  for (const v of [`${north}.${key}`, `platform.${key}`, `${harbour}.${"A".repeat(43)}`, `${harbour}'--.${key}`, key, "", ok(await enter(ruth, good)).token]) assert.equal(await visit(v), 307, v);
  assert.equal((await as(`vardren_session=${harbour}.${key}`).get("/platform")).status, 307); const t = ok(await enter(ruth, good)).token; no(await send("/password", { token: t, password: better }), 410); no(await send("/code", { token: `${north}.${t.split(".")[1]}`, code: at(secret) }), 401); no(await send("", { org: "harbour", email: ruth, password: good }, { origin: "https://evil.example" }), 403);
  await ask(marcus); no(await send("/code", { token: await link(marcus), code: "000000" }), 401); assert.equal((await enter(ruth, good, "northfield")).status, 401); assert.equal((await send("", { org: null, email: ruth, password: good })).status, 401);
});
await step("your own sign-in: change the password, end other sessions, replace the app, and only with a fresh sign-in", async () => {
  await rewind(ruth); const fresh = async () => { await rewind(ruth); return as((await send("/code", { token: ok(await enter(ruth, good)).token, code: at(secret) })).cookie); }; const a = await fresh(), b = await fresh(); assert.match((await a.get("/office/security")).data, /iPhone/);
  no(await a.act("me.password", { current: "not this one", password: better, again: better }), 400, /current password/); no(await a.act("me.password", { current: good, password: better, again: good }), 400, /different/); no(await a.act("me.password", { current: good, password: good, again: good }), 400, /already/);
  ok(await a.act("me.sessions.end", {})); assert.equal((await b.get("/office")).status, 307); assert.equal((await a.get("/office")).status, 200);
  await db.query("update sessions set auth_at = now() - interval '20 minutes'"); for (const [name, body] of [["me.password", { current: good, password: better, again: better }], ["me.app.start", {}], ["me.codes", {}], ["me.app.remove", {}]]) no(await a.act(name, body), 403, /reauth/);
  const c = await fresh(); no(await c.act("me.app.remove", {}), 403, /needs a second step/); const s = ok(await c.act("me.app.start", {})); no(await c.act("me.app.confirm", { token: s.token, code: "000000" }), 400); const swapped = ok(await c.act("me.app.confirm", { token: s.token, code: at(s.secret) })).recovery; assert.equal(swapped.length, 10); assert.equal((await a.get("/office")).status, 307);
  await rewind(ruth); const t = ok(await enter(ruth, good)).token; no(await send("/code", { token: t, code: at(secret) }), 401); no(await send("/code", { token: t, code: codes[3] }), 401); secret = s.secret; codes = ok(await c.act("me.codes", {})).recovery; no(await send("/code", { token: t, code: swapped[0] }), 401);
  ok(await c.act("me.password", { current: good, password: better, again: better })); assert.equal((await c.get("/office")).status, 307); assert.equal((await enter(ruth, good)).status, 401); assert.equal(ok(await enter(ruth, better)).step, "code");
});
await step("a session ends when unused, when it is old, when they leave and when the organisation is suspended", async () => {
  const get = async () => { await rewind(ruth); await db.query("update logins set code_failed = 0"); return as((await send("/code", { token: ok(await enter(ruth, better)).token, code: at(secret) })).cookie); }, dead = async (u) => assert.equal((await u.get("/office")).status, 307), live = async (u) => assert.equal((await u.get("/office")).status, 200);
  let u = await get(); await live(u); await db.query("update sessions set seen_at = now() - interval '119 minutes'"); await live(u); await db.query("update sessions set seen_at = now() - interval '121 minutes'"); await dead(u); const m = await marcusIn(); await db.query("update sessions set seen_at = now() - interval '5 hours'"); assert.equal((await m.get("/field")).status, 200);
  u = await get(); await db.query("update sessions set expires_at = now()"); await dead(u); u = await get(); await db.query("update organisations set status = 'suspended' where id = $1", [harbour]); await dead(u); assert.equal((await enter(ruth, better)).status, 401); await db.query("update organisations set status = 'active' where id = $1", [harbour]); await live(u);
  const x = await marcusIn(), colin = await login("harbour", "colin@harbour.example"), p = await one("select * from people where email = $1", [marcus]), save = (active) => colin.act("person.update", { id: p.id, displayName: p.display_name, jobTitle: p.job_title, role: p.role, siteIds: p.site_ids, active }); ok(await save(false)); assert.equal((await x.get("/field")).status, 307); assert.equal((await enter(marcus, good)).status, 401); ok(await save(true)); assert.equal((await x.get("/field")).status, 307, "coming back does not revive old sessions"); ok(await enter(marcus, good));
});
await step("an administrator can remove someone's lost authenticator, but not their own, and nobody else can", async () => {
  const colin = await login("harbour", "colin@harbour.example"), priya = await login("harbour", "priya@harbour.example"), id = (await one("select id from people where email = $1", [ruth])).id, own = (await one("select id from people where email = 'colin@harbour.example'")).id;
  no(await priya.act("person.mfa_reset", { id }), 403); no(await colin.act("person.mfa_reset", { id: own }), 409); ok(await colin.act("person.mfa_reset", { id })); no(await colin.act("person.mfa_reset", { id }), 409); assert.equal(ok(await enter(ruth, better)).step, "enrol"); assert.ok(await n("audit_events where action = 'mfa.reset'")); no(await priya.act("person.invite_again", { id }), 403); ok(await colin.act("person.invite_again", { id }));
});
await step("the platform console: its own accounts, its own codes, and nothing in it opens a company", async () => {
  const email = "ops@vardren.example", token = "B".repeat(43); await db.query("insert into platform_sign_in_steps (token_hash, email, purpose, expires_at) values (encode(sha256($1::bytea), 'hex'), $2, 'password', now() + interval '1 hour')", [token, email]); assert.equal(ok(await send("/password", { token: `platform.${token}`, password: good })).platform, true);
  const r = ok(await send("", { org: null, email, password: good })); assert.equal(r.step, "enrol"); const done = await send("/code", { token: r.token, code: at(r.secret) }); assert.equal(ok(done).home, "/platform"); const ops = as(done.cookie); assert.equal((await ops.get("/platform/security")).status, 200); assert.equal((await ops.get("/office")).status, 307); no(await ops.act("me.codes", {}), 401); ok(await ops.call("/api/platform/me.codes", {}));
  no(await ops.call("/api/platform/org.mfa", { org: harbour, email: marcus }), 404); no(await ops.call("/api/platform/org.mfa", { org: harbour, email: ruth }), 409);
  const c = ok(await enter(ruth, better)); ok(await send("/code", { token: c.token, code: at(c.secret) })); ok(await ops.call("/api/platform/org.mfa", { org: harbour, email: ruth })); assert.equal(ok(await enter(ruth, better)).step, "enrol"); assert.ok(await n("outbox where payload->>'subject' like 'Vardren support removed%' and payload->>'to' = 'colin@harbour.example'"));
});
await step("a first administrator's temporary password: 24 hours, replaced once, then out of Vardren's hands", async () => {
  const ops = await login(null, "ops@vardren.example"), slug = `temp-${Date.now()}`, first = "Granite-Otter-51", email = "fifth@fifth.example", input = { legalName: "Fifth Example Ltd", slug, adminName: "Fifth Admin", adminEmail: email }; const set = (password, org) => ops.call("/api/platform/org.password", { org, password });
  no(await ops.call("/api/platform/org.create", { ...input, password: "short" }), 400, /12 characters/); assert.equal(await n("organisations where slug = $1", [slug]), 0); const id = ok(await ops.call("/api/platform/org.create", { ...input, password: first })).id; await into(id);
  try {
    const due = await one("select extract(epoch from temporary_until - now())::int as s from logins"); assert.ok(due.s > 86_300 && due.s <= 86_400); for (const t of ["logins", "audit_events", "outbox", "platform_audit"]) assert.equal(await n(`${t} x where x::text ilike '%granite-otter%'`), 0, t); assert.match((await one("select payload->>'text' as t from outbox order by id desc limit 1")).t, /within 24 hours/);
    const r = ok(await enter(email, first, slug)); assert.equal(r.step, "enrol"); const done = await send("/code", { token: r.token, code: at(r.secret) }); assert.equal(ok(done).home, "/office/password"); const a = as(done.cookie); assert.match((await a.get("/office")).data, /using a temporary password/); assert.match((await ops.get(`/platform/org/${id}`)).data, /First administrator/);
    no(await a.act("me.password", { password: first, again: first }), 400, /different password/); await db.query("update logins set temporary_until = now() - interval '1 second'"); no(await enter(email, first, slug), 403, /has run out/); no(await enter(email, "not the password", slug), 401); assert.match((await ops.get(`/platform/org/${id}`)).data, /ran out/);
    ok(await set("Second-Temp-Pass-9", id)); assert.equal((await a.get("/office")).status, 307); await rewind(email); const again = ok(await enter(email, "Second-Temp-Pass-9", slug)); assert.equal(again.step, "code"); const b = as((await send("/code", { token: again.token, code: at(r.secret) })).cookie); await db.query("update sessions set expires_at = expires_at"); ok(await b.act("me.password", { password: "My-Own-Words-77", again: "My-Own-Words-77" }));
    no(await set(first, id), 409, /of their own/); no(await set(first, harbour), 409); assert.doesNotMatch((await ops.get(`/platform/org/${id}`)).data, /First administrator/);
  } finally { await into(harbour); }
});
await step("an officer's sign-in from before every role needed a second step stops working, and they are asked to set one up", async () => {
  const who = "siobhan@harbour.example"; await ask(who); ok(await send("/password", { token: await link(who), password: good }));
  const secret2 = "old-session-" + Date.now(), id = (await one("select id from people where email = $1", [who])).id;
  await db.query("insert into sessions (token_hash, person_id, second_factor, method, device, expires_at) values (encode(sha256($1::bytea), 'hex'), $2, false, 'password', 'test', now() + interval '1 hour')", [secret2, id]);
  assert.equal((await as(`vardren_session=${harbour}.${secret2}`).get("/field/shifts")).status, 307, "a session without a second step no longer counts");
  assert.equal(ok(await enter(who, good)).step, "enrol");
});
await db.end(); finish();
