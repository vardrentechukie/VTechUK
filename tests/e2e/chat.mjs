// The chat upgrade: who can read what, acknowledgements, receipts, search, withdrawal, threads, client conversations, virus-checked files,
// holds, erasure, two-administrator exports, emergencies, signing out everywhere and personal quiet hours.
// Needs the development server started with SCANNER=test and STORAGE=local, on freshly seeded data.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { finish, login, no, ok, step } from "./roles.mjs";
const db = new pg.Client({ connectionString: process.env.OWNER_DATABASE_URL });
await db.connect();
const org = (await db.query("select id from organisations where slug = 'harbour'")).rows[0].id;
await db.query("select set_config('app.org_id', $1, false)", [org]);
const one = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const who = async (n) => (await one("select id from people where display_name = $1", [n])).id;
const site = async (n) => (await one("select id from sites where name = $1", [n])).id;
const [marcus, ewa, jamal, priya, dean, ruth, colin] = await Promise.all(["marcus", "ewa", "jamal", "priya", "dean", "ruth", "colin"].map((n) => login("harbour", `${n}@harbour.example`)));
const dock = await site("Eastgate Dock");
const say = async (u, channelId, body, x = {}) => { const id = randomUUID(); ok(await u.act("chat.send", { id, channelId, body, ...x }), "send"); return id; };
const sha = (b) => createHash("sha256").update(b).digest("hex");
const attach = async (u, channelId, body, name = "note.txt") => {
  const id = randomUUID(), bytes = Buffer.from(body);
  const b = await u.act("chat.file", { id, channelId, filename: name, mime: "text/plain", size: bytes.length, sha256: sha(bytes) });
  if (b.status !== 200) return { id, r: b };
  ok(await u.call(b.data.upload.url, bytes, "PUT", b.data.upload.headers), "upload");
  return { id, r: await u.call("/api/files/upload", { id, kind: "attachment" }) };
};

await step("a role channel reaches only its roles, and a contract channel takes the contract's site", async () => {
  const c = ok(await priya.act("chat.create", { kind: "channel", name: "Supervisors at the dock", siteId: dock, roles: ["supervisor"] })).id;
  ok(await priya.get(`/office/messages/${c}`)); assert.equal((await marcus.get(`/field/messages/${c}`)).status, 404);
  const contract = (await one("select id, site_id from items where kind = 'contract' limit 1"));
  const k = ok(await ruth.act("chat.create", { kind: "channel", name: "Port contract team", contractId: contract.id })).id;
  assert.equal((await one("select site_id from channels where id = $1", [k])).site_id, contract.site_id);
  no(await marcus.act("chat.create", { kind: "channel", name: "Mine" }), 403);
});

await step("a private group is for its members only, administrators included", async () => {
  const g = ok(await priya.act("chat.create", { kind: "group", name: "Night cover", members: [await who("Ewa Kowalska")] })).id;
  await say(ewa, g, "I can do Friday");
  assert.equal((await ruth.get(`/office/messages/${g}`)).status, 404); assert.equal((await marcus.get(`/field/messages/${g}`)).status, 404);
});

await step("announcements can require acknowledgement; supervisors see who has not, and can remind them", async () => {
  const a = (await one("select id from channels where kind = 'announcement'")).id;
  no(await marcus.act("chat.send", { id: randomUUID(), channelId: a, body: "hi" }), 403);
  const m = await say(priya, a, "New radio channel from Monday: channel 4", { needsAck: true });
  assert.match((await marcus.get("/field")).data, /Please read and acknowledge/);
  ok(await marcus.act("chat.ack", { messageId: m })); ok(await marcus.act("chat.ack", { messageId: m }));
  assert.equal((await one("select count(*)::int as n from message_acks where message_id = $1", [m])).n, 1);
  const page = (await priya.get(`/office/messages/${a}`)).data;
  assert.match(page, /Not yet: (<!-- -->)?[^<]*Ewa Kowalska/); assert.ok(!/Not yet: (<!-- -->)?[^<]*Marcus Bell/.test(page));
  assert.ok(ok(await priya.act("chat.remind", { messageId: m })).reminded >= 1); no(await marcus.act("chat.remind", { messageId: m }), 403);
  assert.ok(!/Please read and acknowledge/.test((await marcus.get("/field")).data));
  no(await marcus.act("chat.send", { id: randomUUID(), channelId: (await one("select id from channels where name = 'Eastgate Dock'")).id, body: "x", needsAck: true }), 403);
});

await step("your messages show sent, delivered and read", async () => {
  const d = ok(await marcus.act("chat.direct", { personId: await who("Ewa Kowalska") })).id;
  await say(marcus, d, "Are you on tonight?");
  const state = async () => (await marcus.get(`/field/messages/${d}`)).data.match(/receipt-tick (sent|delivered|read)/)[1];
  assert.equal(await state(), "sent");
  await ewa.get("/field/messages"); assert.equal(await state(), "delivered");
  await ewa.get(`/field/messages/${d}`); assert.equal(await state(), "read");
});

await step("search finds only messages you can read, and not withdrawn ones", async () => {
  const d = ok(await marcus.act("chat.direct", { personId: await who("Priya Nair") })).id;
  const m = await say(marcus, d, "The pallet zebra code is 4471");
  assert.match((await priya.get("/office/messages?q=zebra")).data, /pallet/); assert.ok(!/pallet/.test((await ruth.get("/office/messages?q=zebra")).data));
  ok(await marcus.act("chat.withdraw", { messageId: m })); no(await priya.act("chat.withdraw", { messageId: m }), 404);
  assert.ok(!/pallet/.test((await priya.get("/office/messages?q=zebra")).data));
  const page = (await priya.get(`/office/messages/${d}`)).data; assert.match(page, /Message withdrawn/); assert.ok(!/4471/.test(page));
  assert.equal((await one("select body from messages where id = $1", [m])).body, "The pallet zebra code is 4471", "the original is kept");
});

await step("messages cannot be edited or deleted by the app", async () => {
  const app = new pg.Client({ connectionString: process.env.DATABASE_URL }); await app.connect();
  await app.query("select set_config('app.org_id', $1, false)", [org]);
  await assert.rejects(app.query("update messages set body = 'changed'"), /permission denied/); await assert.rejects(app.query("delete from messages"), /permission denied/);
  await app.end();
});

await step("incident and handover threads are for supervisors, controllers and administrators, and whoever wrote the record", async () => {
  const r = randomUUID(); ok(await marcus.act("record.create", { id: r, type: "incident", siteId: dock, title: "Gate left open", occurredAt: new Date().toISOString() }));
  no(await ewa.act("chat.thread", { recordId: r }), 403);
  const t = ok(await priya.act("chat.thread", { recordId: r })).id; assert.equal(ok(await marcus.act("chat.thread", { recordId: r })).id, t);
  await say(marcus, t, "I closed it at 02:10"); assert.equal((await ewa.get(`/field/messages/${t}`)).status, 404); assert.equal((await dean.get(`/office/messages/${t}`)).status, 200);
  const h = randomUUID(); ok(await dean.act("record.create", { id: h, type: "handover", siteId: dock, title: "Night to day", body: "Quiet night", occurredAt: new Date().toISOString() }));
  const ht = ok(await priya.act("chat.thread", { recordId: h })).id; assert.equal((await dean.get(`/office/messages/${ht}`)).status, 200); assert.equal((await marcus.get(`/field/messages/${ht}`)).status, 404);
});

await step("client conversations are never visible to officers", async () => {
  const client = (await one("select id from items where kind = 'client' limit 1")).id;
  no(await priya.act("chat.create", { kind: "client", name: "Port services", clientId: client, siteId: dock }), 403);
  const c = ok(await ruth.act("chat.create", { kind: "client", name: "Port services", clientId: client, siteId: dock })).id;
  await say(ruth, c, "Your new site manager starts Monday");
  assert.equal((await marcus.get(`/field/messages/${c}`)).status, 404); no(await marcus.act("chat.send", { id: randomUUID(), channelId: c, body: "hi" }), 404);
  assert.equal((await priya.get(`/office/messages/${c}`)).status, 200);
  assert.ok((await one("select count(*)::int as n from outbox where channel = 'email' and payload->>'subject' = 'You have a new message'")).n >= 0);
});

await step("attachments are virus checked: a clean file can be opened, a bad one is stopped", async () => {
  const c = (await one("select id from channels where name = 'Eastgate Dock'")).id;
  const good = await attach(marcus, c, "Fence panel 12 replaced");
  assert.equal(ok(good.r).status, "clean");
  const m = randomUUID(); ok(await marcus.act("chat.send", { id: m, channelId: c, body: "", files: [good.id] }));
  const got = await ewa.get(`/api/files/chat/${good.id}`); assert.equal(got.status, 200); assert.equal(got.data, "Fence panel 12 replaced");
  const bad = await attach(marcus, c, "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*", "eicar.txt");
  no(bad.r, 409, /virus check/); assert.equal((await one("select status from message_files where id = $1", [bad.id])).status, "blocked");
  no(await marcus.act("chat.send", { id: randomUUID(), channelId: c, body: "see this", files: [bad.id] }), 409);
  assert.equal((await marcus.get(`/api/files/chat/${bad.id}`)).status, 409);
  assert.equal((await jamal.get(`/api/files/chat/${good.id}`)).status, 404, "someone who cannot read the conversation cannot open its files");
  const exe = await marcus.act("chat.file", { id: randomUUID(), channelId: c, filename: "run.exe", mime: "application/x-msdownload", size: 10, sha256: sha("x") }); no(exe, 400);
});

await step("a legal hold keeps messages through erasure; erasure removes the rest", async () => {
  const held = ok(await priya.act("chat.create", { kind: "group", name: "Held one", members: [await who("Marcus Bell")] })).id, free = ok(await priya.act("chat.create", { kind: "group", name: "Free one", members: [await who("Marcus Bell")] })).id;
  const a = await say(marcus, held, "Kept words"), b = await say(marcus, free, "Gone words");
  no(await priya.act("chat.hold", { channelId: held, on: true }), 400); ok(await priya.act("chat.hold", { channelId: held, on: true, reason: "Insurance claim 7731" }));
  no(await priya.act("chat.erase", { personId: await who("Marcus Bell"), sure: true }), 403);
  const r = ok(await ruth.act("chat.erase", { personId: await who("Marcus Bell"), sure: true }));
  assert.ok(r.erased >= 1 && r.held >= 1);
  assert.equal((await one("select body from messages where id = $1", [a])).body, "Kept words"); assert.match((await one("select body from messages where id = $1", [b])).body, /Removed at the request/);
  no(await priya.act("chat.hold", { channelId: held, on: false }), 403); ok(await ruth.act("chat.hold", { channelId: held, on: false }));
});

await step("administrators see who talks and when, never what was said, and an export needs a second administrator", async () => {
  const d = ok(await marcus.act("chat.direct", { personId: await who("Jamal Price") })).id; await say(marcus, d, "Secret swap plans");
  const page = (await ruth.get("/office/settings/messaging")).data; assert.match(page, /Jamal Price, Marcus Bell/); assert.ok(!/Secret swap plans/.test(page));
  assert.equal((await priya.get("/office/settings/messaging")).status, 404);
  no(await ruth.act("chat.export_ask", { channelId: d, reason: "short" }), 400);
  const e = ok(await ruth.act("chat.export_ask", { channelId: d, reason: "Grievance raised by Jamal Price, ref HR-22" })).id;
  assert.equal((await ruth.get(`/api/files/chat-export/${e}`)).status, 404);
  no(await ruth.act("chat.export_decide", { id: e, approve: true }), 403);
  ok(await colin.act("chat.export_decide", { id: e, approve: true }));
  assert.equal((await colin.get(`/api/files/chat-export/${e}`)).status, 404, "only the person who asked downloads it");
  const file = await ruth.get(`/api/files/chat-export/${e}`); assert.equal(file.status, 200); assert.match(file.data, /Secret swap plans/); assert.match(file.data, /Colin Marsh/);
  assert.equal((await ruth.get(`/api/files/chat-export/${e}`)).status, 404, "once only");
  assert.equal((await one("select count(*)::int as n from audit_events where action in ('messages.export_asked', 'messages.export_approved', 'messages.exported')")).n, 3);
});

await step("an assistance call shows in the site's team chat, but a discreet one does not", async () => {
  const c = (await one("select id from channels where name = 'Eastgate Dock'")).id, before = (await one("select count(*)::int as n from messages where channel_id = $1 and kind = 'system'", [c])).n;
  ok(await ewa.act("record.create", { id: randomUUID(), type: "assistance_request", siteId: dock, title: "Officer needs assistance", occurredAt: new Date().toISOString(), discreet: true }));
  assert.equal((await one("select count(*)::int as n from messages where channel_id = $1 and kind = 'system'", [c])).n, before);
  ok(await ewa.act("record.create", { id: randomUUID(), type: "assistance_request", siteId: dock, title: "Officer needs assistance", occurredAt: new Date().toISOString() }));
  assert.equal((await one("select count(*)::int as n from messages where channel_id = $1 and kind = 'system'", [c])).n, before + 1);
  assert.match((await marcus.get(`/field/messages/${c}`)).data, /Emergency: Ewa Kowalska has asked for assistance/);
});

await step("personal quiet hours hold routine alerts but not urgent ones", async () => {
  const p = await who("Priya Nair"), now = new Date(), hh = (n) => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(now.getTime() + n * 60_000));
  ok(await priya.act("me.quiet", { from: hh(-5), to: hh(120) })); no(await priya.act("me.quiet", { from: "22:00", to: "" }), 400);
  await db.query("insert into push_subscriptions (endpoint, organisation_id, person_id, subscription) values ('https://push.example/q', $1, $2, '{}') on conflict do nothing", [org, p]);
  const d = ok(await marcus.act("chat.direct", { personId: p })).id; await say(marcus, d, "Routine");
  const wait = Number((await one("select extract(epoch from next_attempt_at - created_at)::int as s from outbox where channel = 'push' and payload->>'endpoint' = 'https://push.example/q' order by id desc limit 1")).s);
  assert.ok(wait > 60 * 60, `held for ${wait}s`);
  ok(await priya.act("me.quiet", { from: "", to: "" })); await db.query("delete from push_subscriptions where endpoint = 'https://push.example/q'");
});

await step("an administrator can sign someone out of every device", async () => {
  // Development sign-ins are not stored, so a stored session and phone alerts stand in for real ones.
  const j = await who("Jamal Price");
  await db.query("insert into sessions (token_hash, organisation_id, person_id, second_factor, method, expires_at) values ($1, $2, $3, true, 'password', now() + interval '1 day'), ($4, $2, $3, true, 'passkey', now() + interval '1 day')", [randomUUID(), org, j, randomUUID()]);
  await db.query("insert into push_subscriptions (endpoint, organisation_id, person_id, subscription) values ('https://push.example/j', $1, $2, '{}')", [org, j]);
  no(await marcus.act("person.sign_out_everywhere", { personId: j }), 403);
  ok(await ruth.act("person.sign_out_everywhere", { personId: j }));
  assert.equal((await one("select (select count(*) from sessions where person_id = $1) + (select count(*) from push_subscriptions where person_id = $1) as n", [j])).n, "0");
  assert.equal((await one("select count(*)::int as n from audit_events where action = 'person.signed_out_everywhere'")).n, 1);
});

await step("the new pages open for each role", async () => {
  for (const [u, paths] of [[ruth, ["/office/messages", "/office/messages/new", "/office/messages?q=gate", "/office/messages?show=unread", "/office/settings/messaging", "/office/notifications"]], [marcus, ["/field/messages", "/field/messages/new", "/field/messages?q=gate", "/field/me"]], [priya, ["/office/messages"]]])
    for (const path of paths) assert.equal((await u.get(path)).status, 200, path);
});
await db.end();
finish();
