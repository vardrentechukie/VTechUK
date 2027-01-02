// Acts as each role against a running development server with freshly seeded data. BASE (default http://localhost:3000), CRON_SECRET and OWNER_DATABASE_URL must be set.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import pg from "pg";
import { as, base, finish, login, no, ok, step } from "./roles.mjs";
const db = new pg.Client({ connectionString: process.env.OWNER_DATABASE_URL });
await db.connect();
const org = (await db.query("select id from organisations where slug = 'harbour'")).rows[0].id;
await db.query("select set_config('app.org_id', $1, false)", [org]);
const one = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const site = async (n) => (await one("select id from sites where name = $1", [n])).id, who = async (n) => (await one("select id from people where display_name = $1", [n])).id;
const [marcus, ewa, priya, tomasz, dean, farah, ruth, colin, alan] = await Promise.all([["harbour", "marcus@harbour.example"], ["harbour", "ewa@harbour.example"], ["harbour", "priya@harbour.example"], ["harbour", "tomasz@harbour.example"], ["harbour", "dean@harbour.example"], ["harbour", "farah@harbour.example"], ["harbour", "ruth@harbour.example"], ["harbour", "colin@harbour.example"], ["northfield", "alan@northfield.example"]].map((x) => login(...x)));
const ops = await login(null, "ops@vardren.example");
const dock = await site("Eastgate Dock"), plant = await site("Fenner Plant"), day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const inc = randomUUID();

await step("each role lands in its own place", () => assert.deepEqual([marcus.home, priya.home, dean.home, ops.home], ["/field", "/office", "/control", "/platform"]));
await step("unknown people and organisations cannot sign in", async () => { for (const dev of [{ org: "harbour", email: "nobody@x.example" }, { org: "nowhere", email: "ruth@harbour.example" }, { org: "northfield", email: "ruth@harbour.example" }]) assert.equal((await fetch(`${base}/api/session`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ dev }) })).status, 403); });
await step("writes from another site, or with no origin, are refused", async () => { for (const origin of ["https://evil.example", ""]) assert.equal((await fetch(`${base}/api/act/me.readAll`, { method: "POST", headers: { cookie: marcus.cookie, "content-type": "application/json", ...(origin && { origin }) }, body: "{}" })).status, 403); });
await step("an incident sent twice is stored once", async () => { const input = { id: inc, type: "incident", siteId: dock, title: "Ladder left against wall", body: "By Bay 2.", occurredAt: new Date().toISOString() }; const a = ok(await marcus.act("record.create", input)), b = ok(await marcus.act("record.create", input)); assert.equal(a.reference, b.reference); });
await step("someone else cannot reuse that id", async () => no(await ewa.act("record.create", { id: inc, type: "incident", siteId: dock, title: "Something else" }), 409));
await step("an officer cannot report at a site they do not cover", async () => no(await marcus.act("record.create", { id: randomUUID(), type: "incident", siteId: plant, title: "Not my site" }), 403));
await step("officers cannot approve, see each other's records, or open other organisations' records", async () => { no(await marcus.act("record.move", { id: inc, to: "approved" }), 409); assert.equal((await ewa.get(`/field/records/${inc}`)).status, 404); assert.equal((await alan.get(`/office/records/${inc}`)).status, 404); no(await alan.act("record.move", { id: inc, to: "approved" }), 404); });
await step("sending back needs a reason, then the officer corrects and resubmits", async () => { no(await priya.act("record.move", { id: inc, to: "rejected" }), 400); ok(await priya.act("record.move", { id: inc, to: "rejected", note: "Say who moved it" })); ok(await marcus.act("record.amend", { id: inc, title: "Ladder left against wall", body: "By Bay 2. I moved it to the store.", reason: "Added who moved it" })); ok(await marcus.act("record.move", { id: inc, to: "pending" })); });
await step("approve, lock, amend a locked record, and keep every version", async () => { ok(await priya.act("record.move", { id: inc, to: "approved" })); ok(await priya.act("record.move", { id: inc, to: "locked" })); no(await marcus.act("record.amend", { id: inc, title: "Changed", body: "x", reason: "Trying it on" }), 403); ok(await priya.act("record.amend", { id: inc, title: "Ladder left against wall", body: "By Bay 3.", reason: "Wrong bay number" })); assert.equal((await one("select count(*)::int as n from record_versions where record_id = $1", [inc])).n, 7); });
await step("a supervisor cannot approve their own record", async () => { const id = randomUUID(); ok(await priya.act("record.create", { id, type: "incident", siteId: dock, title: "My own report" })); no(await priya.act("record.move", { id, to: "approved" }), 409, /own record/); ok(await tomasz.act("record.move", { id, to: "approved" })); });
await step("medical records are hidden without clearance, administrators included, and reading is recorded", async () => { const id = (await one("select id from records where type = 'medical'")).id; for (const u of [priya, ruth, dean]) assert.equal((await u.get(`/office/records/${id}`)).status, 404); assert.equal((await tomasz.get(`/office/records/${id}`)).status, 200); assert.equal((await one("select count(*)::int as n from audit_events where action = 'record.read' and target_id = $1", [id])).n, 1); });
await step("the feed shows only what each person may read, never the words of a restricted record, and does not count as reading one", async () => {
  const med = await one("select id, title, body, organisation_id as o, author_id as a from records where type = 'medical'"), inc = await one("select id, title from records where title = 'Refrigerated trailer alarm sounding'"), [a, b] = [med.id, inc.id].sort(), reads = async () => (await one("select count(*)::int as n from audit_events where action = 'record.read'")).n, before = await reads();
  await db.query("insert into record_links (organisation_id, a, b, created_by) values ($1, $2, $3, $4)", [med.o, a, b, med.a]); assert.ok(med.body.length > 10);
  const cleared = (await tomasz.get("/office")).data, not = (await priya.get("/office")).data; assert.ok(cleared.includes(med.id) && not.includes(inc.id)); for (const page of [cleared, not]) assert.ok(!page.includes(med.body.slice(0, 30))); assert.ok(!not.includes(med.id) && !not.includes(med.title)); assert.equal(await reads(), before);
  for (const address of ["/office?q=jamal", "/office/records?q=jamal", "/office/records?view=table"]) { assert.match((await ruth.get(address)).data, /Forced shutter/); assert.doesNotMatch((await alan.get(address)).data, /Forced shutter|Jamal Price/); }
  const serious = (await ruth.get("/office?serious=1&type=incident")).data; assert.match(serious, /Forced shutter/); assert.doesNotMatch(serious, /Broken barrier arm/); const odd = await ruth.get("/office?type=nonsense&status=%27&site=x&n=-5&q=%25%27%3B"); assert.equal(odd.status, 200);
  await db.query("delete from record_links where a = $1 and b = $2", [a, b]); assert.equal((await marcus.get("/office")).status, 307); assert.match((await priya.get("/office/todo")).data, /Records to review/);
});
await step("an incident in parts: saved, searched, corrected with its history, counted, and never shown to people who may not read it", async () => {
  const id = randomUUID(), details = { kind: "theft", place: "Aisle 4", people: [{ role: "suspect", name: "Zebedee Quill", clothing: "Tartan cape", known: true }, { role: "witness", name: "Wendy Ness", contact: "07700 900123" }], vehicles: [{ plate: "zz99 qqq", looks: "Green van" }], items: [{ name: "Whisky", quantity: 3, pence: 2499 }, { name: "Gin", pence: 1000, outcome: "recovered" }], actions: ["police"], policeRef: "CAD 77", flags: ["weapon"] };
  const input = { id, type: "incident", title: "Theft, Aisle 4", body: "He ran out past the tills.", siteId: dock, priority: "high", details };
  no(await marcus.act("record.create", { ...input, id: randomUUID(), occurredAt: new Date(Date.now() - 40 * 86_400_000).toISOString() }), 400, /more than a month ago/); no(await marcus.act("record.create", { ...input, id: randomUUID(), details: { kind: "theft", people: [{ role: "suspect" }] } }), 400); no(await marcus.act("record.create", { ...input, id: randomUUID(), siteId: plant }), 403);
  const at = new Date(Date.now() - 6 * 86_400_000).toISOString(); ok(await marcus.act("record.create", { ...input, occurredAt: at })); assert.equal(ok(await marcus.act("record.create", { ...input, occurredAt: at })).repeated, true); assert.equal((await one("select occurred_at from records where id = $1", [id])).occurred_at.toISOString(), at, "kept as said, not moved");
  const page = (await priya.get(`/office/records/${id}`)).data; for (const s of ["Zebedee Quill", "Tartan cape", "ZZ99 QQQ", "CAD 77", "07700 900123", "£74.97"]) assert.ok(page.includes(s), s);
  for (const q of ["zebedee", "zz99", "tartan"]) { assert.ok((await priya.get(`/office/records?q=${q}`)).data.includes(id), q); assert.ok(!(await alan.get(`/office/records?q=${q}`)).data.includes(id)); }
  const feed = (await priya.get("/office?kind=theft")).data; assert.ok(feed.includes(id) && feed.includes("ZZ99 QQQ") && !feed.includes("07700 900123") && !feed.includes("Forced shutter")); assert.ok(!(await priya.get("/office?kind=fire")).data.includes(id));
  assert.equal((await alan.get(`/office/records/${id}`)).status, 404); assert.equal((await ewa.get(`/field/records/${id}`)).status, 404);
  const kept = (await one("select data->'details' as d from records where id = $1", [id])).d, fix = { id, title: input.title, body: input.body, reason: "The plate was misread" }; no(await priya.act("record.amend", { ...fix, details: kept }), 400, /Nothing has changed/); no(await marcus.act("record.amend", { ...fix, details: kept }), 403);
  ok(await priya.act("record.amend", { ...fix, details: { ...kept, vehicles: [{ plate: "ZZ98 QQQ", looks: "Green van" }] } })); const v = (await db.query("select version, data->'details'->'vehicles'->0->>'plate' as plate from record_versions where record_id = $1 order by version", [id])).rows; assert.deepEqual(v.map((x) => x.plate), ["ZZ99 QQQ", "ZZ98 QQQ"]); const after = (await priya.get(`/office/records/${id}`)).data; assert.ok(after.includes("ZZ98 QQQ") && after.includes("ZZ99 QQQ"), "the old plate stays in the history");
  const report = (await ruth.get("/office/reports")).data; assert.match(report, /£74\.97/); assert.match(report, /£10\.00/); assert.match(report, /kind=theft/); const csv = (await ruth.get(`/api/export?what=records&from=${day(-29)}&to=${day(0)}`)).data; assert.match(csv, /Theft,Aisle 4,74\.97,10,CAD 77/); assert.doesNotMatch(csv, /Zebedee|Wendy|ZZ98/);
});

const lw = randomUUID();
await step("lone worker: late sync is overdue at once, the job alerts, and check-in clears it", async () => {
  ok(await marcus.act("record.create", { id: lw, type: "lone_worker_check", siteId: dock, title: "Tank farm walk", checkInMinutes: 15, occurredAt: new Date(Date.now() - 27 * 60_000).toISOString() }));
  const job = async (s) => fetch(`${base}/api/jobs/minute`, { method: "POST", headers: { "x-job-secret": s } });
  assert.equal((await job("wrong")).status, 401);
  const r = await job(process.env.CRON_SECRET); assert.equal(r.status, 200, await r.clone().text());
  const x = await one("select status, escalated_at from records where id = $1", [lw]); assert.equal(x.status, "overdue"); assert.ok(x.escalated_at);
  assert.ok((await one("select count(*)::int as n from notifications where person_id = $1 and urgent", [await who("Dean Whitlock")])).n >= 2);
  no(await ewa.act("record.checkIn", { id: lw }), 404);
  ok(await marcus.act("record.checkIn", { id: lw })); assert.equal((await one("select status from records where id = $1", [lw])).status, "active");
  assert.equal((await one("select count(*)::int as n from notifications where person_id = $1 and title = 'Marcus Bell has checked in and is safe'", [await who("Dean Whitlock")])).n, 1, "the control room hears a late officer is safe");
});
await step("an old check-in arriving late never moves the clock back", async () => { const before = (await one("select due_at from records where id = $1", [lw])).due_at; ok(await marcus.act("record.checkIn", { id: lw, at: new Date(Date.now() - 600_000).toISOString() })); assert.equal((await one("select due_at from records where id = $1", [lw])).due_at.getTime(), before.getTime()); });
await step("finishing a shift closes the officer's lone-worker check, and an overdue one tells the control room they are safe", async () => {
  const s = (await one("select id from shifts where status = 'on' and person_id = $1", [await who("Marcus Bell")])).id;
  await db.query("update records set status = 'overdue', due_at = now() - interval '3 minutes' where id = $1", [lw]);
  const dean0 = (await one("select count(*)::int as n from notifications where person_id = $1 and title like '%finished their shift and is safe%'", [await who("Dean Whitlock")])).n;
  no(await ewa.act("shift.finish", { id: s }), 403); ok(await marcus.act("shift.finish", { id: s }));
  assert.equal((await one("select status from records where id = $1", [lw])).status, "resolved");
  assert.equal((await one("select reason from record_versions where record_id = $1 order by version desc limit 1", [lw])).reason, "Closed when they finished their shift");
  assert.equal((await one("select count(*)::int as n from notifications where person_id = $1 and title like '%finished their shift and is safe%'", [await who("Dean Whitlock")])).n, dean0 + 1);
});
await step("a shift still open half an hour after it ends is flagged once, to the officer and their supervisor", async () => {
  const me = await who("Marcus Bell"), id = (await one("insert into shifts (organisation_id, site_id, person_id, starts_at, ends_at, status, started_at) select organisation_id, $1, $2, now() - interval '9 hours', now() - interval '40 minutes', 'on', now() - interval '9 hours' from people where id = $2 returning id", [dock, me])).id;
  const job = () => fetch(`${base}/api/jobs/minute`, { method: "POST", headers: { "x-job-secret": process.env.CRON_SECRET } });
  assert.equal((await job()).status, 200); assert.equal((await job()).status, 200);
  assert.ok((await one("select overrun_told_at from shifts where id = $1", [id])).overrun_told_at);
  assert.equal((await one("select count(*)::int as n from audit_events where target_id = $1 and action = 'shift.not_finished'", [id])).n, 1);
  assert.ok((await one("select count(*)::int as n from notifications where person_id = $1 and urgent and title like 'You are still booked on%'", [me])).n >= 1);
  ok(await marcus.act("shift.finish", { id })); await db.query("delete from shifts where id = $1", [id]);
});
await step("at a lone-working site, the officer cannot stop check-ins while on shift; clocking out does", async () => {
  const me = await who("Marcus Bell"), check = randomUUID();
  await db.query("update sites set lone_minutes = 30 where id = $1", [dock]);
  const id = (await one("insert into shifts (organisation_id, site_id, person_id, starts_at, ends_at, status, started_at) select organisation_id, $1, $2, now() - interval '1 hour', now() + interval '6 hours', 'on', now() - interval '1 hour' from people where id = $2 returning id", [dock, me])).id;
  ok(await marcus.act("record.create", { id: check, type: "lone_worker_check", siteId: dock, title: "Working alone at the dock", checkInMinutes: 30 }));
  no(await marcus.act("record.move", { id: check, to: "resolved" }), 409);
  ok(await marcus.act("shift.finish", { id })); assert.equal((await one("select status from records where id = $1", [check])).status, "resolved");
  await db.query("update sites set lone_minutes = null where id = $1", [dock]); await db.query("delete from shifts where id = $1", [id]);
});
await step("a clock-in far from a site that asks for checks goes to a supervisor, who accepts it or asks about it; close ones do not", async () => {
  const me = await who("Marcus Bell"), before = await one("select latitude, longitude, radius_metres, clockin_check from sites where id = $1", [dock]);
  await db.query("update sites set latitude = 51.5, longitude = -0.1, radius_metres = 200, clockin_check = true where id = $1", [dock]);
  const shift = async () => (await one("insert into shifts (organisation_id, site_id, person_id, starts_at, ends_at, status) values ($1, $2, $3, now() + interval '10 minutes', now() + interval '6 hours', 'scheduled') returning id", [org, dock, me])).id;
  const far = await shift();
  ok(await marcus.act("shift.start", { id: far, distance: 900 }));
  assert.equal((await one("select start_review from shifts where id = $1", [far])).start_review, "pending");
  assert.equal((await one("select count(*)::int as n from notifications where person_id = $1 and title = 'Marcus Bell clocked in 900 m from Eastgate Dock'", [await who("Priya Nair")])).n, 1, "the supervisor is asked");
  assert.match((await priya.get(`/office/shifts/${far}`)).data, /Clock-in location/);
  no(await marcus.act("shift.reviewStart", { id: far, outcome: "accepted" }), 403);
  no(await priya.act("shift.reviewStart", { id: far, outcome: "queried" }), 400, /Say what you want to ask/);
  ok(await priya.act("shift.reviewStart", { id: far, outcome: "queried", note: "You were at the depot, not the dock?" }));
  assert.equal((await one("select count(*)::int as n from notifications where person_id = $1 and body = 'You were at the depot, not the dock?'", [me])).n, 1, "the officer sees the question");
  assert.match((await marcus.get("/field/shifts")).data, /Your supervisor asked about your clock-in/);
  ok(await marcus.act("shift.finish", { id: far }));
  const near = await shift(); ok(await marcus.act("shift.start", { id: near, distance: 40 })); assert.equal((await one("select start_review from shifts where id = $1", [near])).start_review, null);
  ok(await marcus.act("shift.finish", { id: near }));
  await db.query("update sites set latitude = $2, longitude = $3, radius_metres = $4, clockin_check = $5 where id = $1", [dock, before.latitude, before.longitude, before.radius_metres, before.clockin_check]);
  await db.query("delete from shifts where id = any($1::uuid[])", [[far, near]]);
});
await step("passkeys: challenges are made for the company, work once, and a forged answer is refused; adding one needs a real device answer", async () => {
  const send = async (body) => { const r = await fetch(`${base}/api/session/passkey`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify(body) }); return { status: r.status, data: await r.json().catch(() => null) }; };
  const o = await send({ stage: "options", org: "harbour" }); assert.equal(o.status, 200); assert.equal(o.data.rpId, new URL(base).hostname); assert.equal(o.data.userVerification, "required");
  const client = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: o.data.challenge, origin: base })).toString("base64url");
  const forged = { id: "AAAA", rawId: "AAAA", type: "public-key", response: { clientDataJSON: client, authenticatorData: "AAAA", signature: "AAAA" }, clientExtensionResults: {} };
  assert.equal((await send({ stage: "verify", org: "harbour", response: forged })).status, 401);
  const again = await send({ stage: "verify", org: "harbour", response: forged }); assert.equal(again.status, 401); assert.match(JSON.stringify(again.data), /took too long/);
  assert.equal((await send({ stage: "options", org: null })).status, 400);
  const add = ok(await marcus.act("me.passkey.options", {})); assert.equal(add.user.name, "marcus@harbour.example"); assert.equal(add.authenticatorSelection.userVerification, "required");
  no(await marcus.act("me.passkey.add", { name: "Phone", response: { id: "AAAA", rawId: "AAAA", type: "public-key", response: { clientDataJSON: Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: add.challenge, origin: base })).toString("base64url"), attestationObject: "AAAA" } } }), 400);
  assert.equal((await one("select count(*)::int as n from passkeys")).n, 0);
});
await step("a lone-working site's interval is saved with the site", async () => {
  const site = await one("select name, address, licence_type, induction_required, radius_metres, latitude, longitude from sites where id = $1", [dock]);
  const base = { id: dock, name: site.name, address: site.address, licenceType: site.licence_type, inductionRequired: site.induction_required, radiusMetres: site.radius_metres, place: site.latitude == null ? "" : `${site.latitude}, ${site.longitude}` };
  no(await ruth.act("site.save", { ...base, loneMinutes: 2 }), 400); ok(await ruth.act("site.save", { ...base, loneMinutes: "30" }));
  assert.equal((await one("select lone_minutes from sites where id = $1", [dock])).lone_minutes, 30);
  ok(await ruth.act("site.save", { ...base, loneMinutes: "" })); assert.equal((await one("select lone_minutes from sites where id = $1", [dock])).lone_minutes, null);
});
await step("assistance requests reach the control room and only a controller or the officer can close them", async () => { const id = randomUUID(); ok(await marcus.act("record.create", { id, type: "assistance_request", siteId: dock, title: "Officer needs assistance" })); no(await priya.act("record.move", { id, to: "resolved" }), 409); ok(await dean.act("record.take", { id })); ok(await dean.act("record.move", { id, to: "resolved", note: "Spoke to him, safe" })); });
await step("a handover is accepted by the next controller, not the one who wrote it", async () => { const id = (await one("select id from records where type = 'handover'")).id; no(await dean.act("handover.accept", { id }), 403); ok(await farah.act("handover.accept", { id })); });
await step("patrol codes must match, and are not shown to officers", async () => { const c = await one("select id from items where kind = 'checkpoint' and title = 'North gate'"); no(await marcus.act("patrol.scan", { id: randomUUID(), checkpointId: c.id, code: "nope" }), 409); ok(await marcus.act("patrol.scan", { id: randomUUID(), checkpointId: c.id, code: "ng7" })); assert.ok(!String((await marcus.get("/field/patrol")).data).includes("NG7")); });

let ev;
await step("evidence: fingerprint checked, wrong bytes and disguised files refused", async () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("pretend picture data")]), sha = (b) => createHash("sha256").update(b).digest("hex");
  const send = async (u, bytes, claim, mime = "image/png") => { const id = randomUUID(); const b = await u.act("evidence.begin", { id, recordId: inc, filename: "bay2.png", mime, size: claim.length, sha256: sha(claim) }); if (b.status !== 200) return { id, r: b }; const put = await u.call(b.data.upload.url, bytes, "PUT", b.data.upload.headers); ok(put, "upload"); return { id, r: await u.call("/api/files/upload", { id, kind: "evidence" }) }; };
  const good = await send(marcus, png, png); ok(good.r); ev = good.id;
  no((await send(marcus, Buffer.concat([png.subarray(0, 20), Buffer.from("tampered")]), png)).r, 409, /not the file/);
  const html = Buffer.from("<script>alert(1)</script> padding"); no((await send(marcus, html, html)).r, 409, /not the type/);
  no((await send(ewa, png, png)).r, 404); no((await send(marcus, html, html, "text/html")).r, 400);
  const f = await priya.get(`/api/files/evidence/${ev}`); assert.equal(f.status, 200); assert.match(f.headers.get("content-security-policy"), /sandbox/); assert.equal((await alan.get(`/api/files/evidence/${ev}`)).status, 404);
  assert.deepEqual(ok(await priya.call(`/api/files/evidence/${ev}`, {})), { intact: true });
});
let link, share;
/** Goes through the emailed code as the recipient would. The code is read from the queue, because nothing is really sent here. */
const shareCall = (token, what, body = {}) => fetch(`${base}/api/share/${token}/${what}`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify(body) });
const codeFor = async (email) => (await one("select payload->>'subject' as s from outbox where payload->>'to' = $1 and payload->>'subject' like 'Your code is %' order by id desc limit 1", [email])).s.slice(-6);
async function openAs(token, email) {
  assert.equal((await shareCall(token, "code")).status, 200); const code = await codeFor(email), wrong = String((Number(code) + 1) % 1_000_000).padStart(6, "0");
  assert.equal((await shareCall(token, "open", { code: wrong })).status, 403); const r = await shareCall(token, "open", { code }); assert.equal(r.status, 200, await r.clone().text()); assert.equal((await shareCall(token, "open", { code })).status, 403, "a code works once");
  return r.headers.get("set-cookie").split(";")[0];
}
await step("sharing needs a second person, works once approved, and stops when revoked", async () => {
  share = ok(await priya.act("share.request", { kind: "evidence", targetId: ev, recipient: "Example Police", recipientEmail: "Desk@police.example", reason: "Investigation", days: 7 })).id;
  no(await priya.act("share.decide", { id: share, to: "approved" }), 403); no(await marcus.act("share.decide", { id: share, to: "approved" }), 403);
  link = ok(await tomasz.act("share.decide", { id: share, to: "approved" })).link;
  const token = link.split("/").pop(), before = await (await fetch(base + link)).text(); assert.ok(!before.includes("bay2.png")); assert.match(before, /d…@police\.example/); assert.equal((await fetch(`${base}/api/files/share/${token}`)).status, 404);
  const cookie = await openAs(token, "desk@police.example"); assert.match(await (await fetch(base + link, { headers: { cookie } })).text(), /bay2\.png/); assert.equal((await fetch(`${base}/api/files/share/${token}`, { headers: { cookie } })).status, 200);
  assert.match(await (await fetch(`${base}/share/${token.slice(0, -2)}xx`)).text(), /does not work/);
  ok(await tomasz.act("share.decide", { id: share, to: "revoked" })); assert.equal((await fetch(`${base}/api/files/share/${token}`, { headers: { cookie } })).status, 404);
});
await step("a client report shows frozen figures and no names", async () => { const s = ok(await priya.act("share.request", { kind: "site_report", targetId: dock, recipient: "Client", recipientEmail: "client@client.example", reason: "Monthly report", days: 7, from: day(-30), to: day(0) })).id; const l = ok(await ruth.act("share.decide", { id: s, to: "approved" })).link; const html = await (await fetch(base + l, { headers: { cookie: await openAs(l.split("/").pop(), "client@client.example") } })).text(); assert.match(html, /Hours worked/); assert.ok(!/Marcus|Ewa|visitor/.test(html)); });
await step("documents: second-person approval, then read and sign", async () => {
  const d = ok(await priya.act("document.create", { title: "Site induction policy", category: "Policy", needsSignature: true })).id, body = Buffer.from("Keep to the marked walkways.\n"), id = randomUUID();
  no(await priya.act("document.move", { id: d, to: "pending" }), 409);
  const b = ok(await priya.act("document.begin", { id, documentId: d, filename: "policy.txt", mime: "text/plain", size: body.length, sha256: createHash("sha256").update(body).digest("hex") })); ok(await priya.call(b.upload.url, body, "PUT", b.upload.headers)); ok(await priya.call("/api/files/upload", { id, kind: "document" }));
  assert.equal((await marcus.get(`/api/files/document/${d}`)).status, 404); ok(await priya.act("document.move", { id: d, to: "pending" })); no(await priya.act("document.move", { id: d, to: "published" }), 403); ok(await ruth.act("document.move", { id: d, to: "published" }));
  assert.equal((await marcus.get(`/api/files/document/${d}`)).data, body.toString()); no(await marcus.act("document.sign", { id: d, typedName: "Marcus Bell", agree: false }), 400); ok(await marcus.act("document.sign", { id: d, typedName: "Marcus Bell", agree: true }));
});
await step("messages: site channels and direct messages stay private", async () => { const c = (await one("select id from channels where name = 'Eastgate Dock'")).id, jamal = await login("harbour", "jamal@harbour.example"); const m = { id: randomUUID(), channelId: c, body: "On my way" }; ok(await marcus.act("chat.send", m)); ok(await marcus.act("chat.send", m)); assert.equal((await one("select count(*)::int as n from messages where id = $1", [m.id])).n, 1); no(await jamal.act("chat.send", { ...m, id: randomUUID() }), 404); const d = ok(await marcus.act("chat.direct", { personId: await who("Priya Nair") })).id; assert.equal(ok(await priya.act("chat.direct", { personId: await who("Marcus Bell") })).id, d); assert.equal((await ruth.get(`/office/messages/${d}`)).status, 404); const a = (await one("select id from channels where kind = 'announcement'")).id; no(await marcus.act("chat.send", { id: randomUUID(), channelId: a, body: "hi" }), 403); });
await step("shifts: expired licence and overlap block, short rest warns", async () => { const s = (person, date, start, end, x = {}) => priya.act("shift.create", { siteId: dock, personId: person, date, start, end, ...x }); const m = await who("Marcus Bell"), e = await who("Ewa Kowalska"); no(await s(e, day(40), "09:00", "17:00"), 409, /licence/); ok(await s(m, day(60), "09:00", "17:00")); no(await s(m, day(60), "12:00", "20:00", { reason: "Agreed with them by phone" }), 409, /overlaps/); no(await s(m, day(60), "20:00", "23:00"), 409, /rest/); ok(await s(m, day(60), "20:00", "23:00", { reason: "Agreed with them by phone" })); no(await marcus.act("shift.create", { siteId: dock, personId: m, date: day(70), start: "09:00", end: "10:00" }), 403); });
await step("shift checks: right-to-work limit, sickness, restriction, site licence and unsigned instructions", async () => {
  const m = await who("Marcus Bell"), mill = await site("Mill Lane Retail Park"), s = (date, x = {}) => tomasz.act("shift.create", { siteId: mill, personId: m, date, start: "09:00", end: "19:00", reason: "Agreed with them by phone", ...x }), add = async (kind, data, x = {}) => ok(await ruth.act("item.create", { kind, personId: m, data, ...x })).id, close = (id, to) => ruth.act("item.move", { id, to });
  const sick = await add("absence", { absenceType: "Sickness", startDate: day(100) }); no(await s(day(101)), 409, /off sick/); ok(await close(sick, "closed"));
  const ban = await add("restriction", { type: "Cannot work at this site", askedBy: "Client", startDate: day(0), approvedBy: "Ruth Adeyemi", notes: "The client asked" }, { siteId: mill }); no(await s(day(101)), 409, /restriction/); ok(await close(ban, "closed"));
  ok(await ruth.act("site.save", { id: mill, name: "Mill Lane Retail Park", licenceType: "SIA Door Supervision" })); no(await s(day(101)), 409, /Door supervision needs a Door Supervision licence/); ok(await ruth.act("site.save", { id: mill, name: "Mill Lane Retail Park", licenceType: "", inductionRequired: true })); no(await s(day(101), { reason: "" }), 409, /induction/); ok(await ruth.act("site.save", { id: mill, name: "Mill Lane Retail Park" }));
  const old = (await one("select id from items where kind = 'right-to-work' and person_id = $1", [m])).id; ok(await ruth.act("item.update", { id: old, data: { method: "Home Office online check", checkedOn: day(-10), weeklyLimit: 20 }, reason: "Permission changed" }));
  const monday = Array.from({ length: 7 }, (_, i) => day(110 + i)).find((x) => new Date(x).getUTCDay() === 1), plus = (n) => new Date(Date.parse(monday) + n * 86_400_000).toISOString().slice(0, 10); ok(await s(monday)); ok(await s(plus(1))); no(await s(plus(2)), 409, /20 hours a week/); ok(await s(plus(7)));
  assert.equal((await priya.get("/office/readiness")).status, 200); assert.equal((await dean.get("/office/readiness")).status, 404);
});
await step("cover: everyone is checked, and the shift moves to the person chosen", async () => { const w = await one("select id from shifts where status = 'scheduled' and person_id = $1 and starts_at > now() + interval '59 days' order by starts_at limit 1", [await who("Marcus Bell")]); const page = await priya.get(`/office/shifts/${w.id}`); assert.match(page.data, /Ewa Kowalska/); assert.match(page.data, /Cannot work it/); no(await priya.act("shift.cover", { id: w.id, personId: await who("Ewa Kowalska"), reason: "Agreed with them by phone" }), 409, /licence/); no(await marcus.act("shift.cover", { id: w.id, personId: await who("Ewa Kowalska") }), 403); });
await step("dispatch: only officers on shift, only their instructions, and every step is logged", async () => {
  const id = (await one("select id from records where title = 'Forced shutter at Unit 12'")).id, ewa1 = await who("Ewa Kowalska"), send = (personId) => dean.act("dispatch.send", { id, personId, instructions: "Go to the rear of Unit 12 and wait for police." });
  no(await send(await who("Siobhan Doyle")), 409, /not on shift/); no(await priya.act("dispatch.send", { id, personId: ewa1, instructions: "Go to the gate" }), 403); const job = ok(await send(ewa1)) && (await one("select id from dispatches where record_id = $1", [id])).id;
  const home = (await ewa.get("/field")).data; assert.match(home, /wait for police/); assert.ok(!home.includes("Forced shutter")); assert.equal((await ewa.get(`/field/records/${id}`)).status, 404);
  no(await marcus.act("dispatch.move", { id: job, to: "accepted" }), 404); no(await ewa.act("dispatch.move", { id: job, to: "arrived" }), 409); ok(await ewa.act("dispatch.move", { id: job, to: "accepted" })); ok(await ewa.act("dispatch.move", { id: job, to: "arrived" })); ok(await dean.act("record.respond", { id, what: "Called 999" })); no(await dean.act("record.respond", { id, what: "Other" }), 400);
  assert.deepEqual((await db.query("select action from responses where record_id = $1 order by id", [id])).rows.map((r) => r.action), ["Sent Ewa Kowalska", "On my way", "Arrived", "Called 999"]);
});
await step("a call for help nobody answers is escalated, and answering it stops that", async () => { const make = async () => { const id = randomUUID(); ok(await ewa.act("record.create", { id, type: "assistance_request", siteId: dock, title: "Officer needs assistance" })); await db.query("update records set created_at = now() - interval '5 minutes' where id = $1", [id]); return id; }; const a = await make(), b = await make(); ok(await dean.act("record.take", { id: a })); await fetch(`${base}/api/jobs/minute`, { method: "POST", headers: { "x-job-secret": process.env.CRON_SECRET } }); const at = async (id) => (await one("select escalated_at from records where id = $1", [id])).escalated_at; assert.equal(await at(a), null); assert.ok(await at(b)); for (const id of [a, b]) ok(await dean.act("record.move", { id, to: "resolved", note: "Safe" })); });
await step("instructions marked for it must be signed before a shift starts, but an offline start is kept and flagged", async () => {
  const body = Buffer.from("New gate rules.\n"), id = randomUUID(), d = ok(await priya.act("document.create", { title: "Dock instructions v2", category: "Assignment instructions", beforeBooking: true, siteId: dock })).id;
  const b = ok(await priya.act("document.begin", { id, documentId: d, filename: "a.txt", mime: "text/plain", size: body.length, sha256: createHash("sha256").update(body).digest("hex") })); ok(await priya.call(b.upload.url, body, "PUT", b.upload.headers)); ok(await priya.call("/api/files/upload", { id, kind: "document" })); ok(await priya.act("document.move", { id: d, to: "pending" })); ok(await tomasz.act("document.move", { id: d, to: "published" }));
  const add = async (person) => (await one("insert into shifts (organisation_id, site_id, person_id, starts_at, ends_at) values ($1, $2, $3, now() - interval '10 minutes', now() + interval '6 hours') returning id", [org, dock, person])).id, s = await add(await who("Marcus Bell"));
  no(await marcus.act("shift.start", { id: s }), 409, /Read and sign/); ok(await marcus.act("document.sign", { id: d, typedName: "Marcus Bell", agree: true })); ok(await marcus.act("shift.start", { id: s }));
  const e = await add(await who("Ewa Kowalska")); ok(await ewa.act("shift.start", { id: e, at: new Date(Date.now() - 300_000).toISOString() })); assert.equal((await one("select count(*)::int as n from audit_events where action = 'shift.started_unsigned'")).n, 1); await db.query("delete from shifts where id = any($1::uuid[])", [[s, e]]);
});
await step("registers: officers add only their own leave, nobody approves their own, and pay items are payroll only", async () => { const x = ok(await marcus.act("item.create", { kind: "leave", personId: await who("Ewa Kowalska"), data: { leaveType: "Unpaid", startDate: day(90), endDate: day(91), hours: 16 } })); assert.equal((await one("select person_id from items where id = $1", [x.id])).person_id, await who("Marcus Bell")); no(await marcus.act("item.move", { id: x.id, to: "approved" }), 403); ok(await priya.act("item.move", { id: x.id, to: "approved" })); no(await marcus.act("item.create", { kind: "licence", data: {} }), 403); no(await priya.act("item.create", { kind: "allowance", data: {} }), 403); no(await ruth.act("item.create", { kind: "subject", data: { name: "x", grounds: "y" } }), 404); });
await step("the daily job expires licences and says so", async () => { const r = await fetch(`${base}/api/jobs/daily`, { method: "POST", headers: { "x-job-secret": process.env.CRON_SECRET } }); assert.equal(r.status, 200); assert.equal((await r.json()).totals.expired, 1); assert.equal((await one("select i.status from items i join people p on p.id = i.person_id where i.kind = 'licence' and p.display_name = 'Jamal Price'")).status, "expired"); });
await step("payroll: two people, exact sums, and nothing paid twice", async () => {
  no(await priya.act("pay.create", { from: day(-15), to: day(0) }), 403);
  const run = ok(await ruth.act("pay.create", { from: day(-15), to: day(0) })).id, line = async (n) => (await one("select line from pay_lines l join people p on p.id = l.person_id where pay_run_id = $1 and p.display_name = $2", [run, n])).line;
  const m = await line("Marcus Bell"), e = await line("Ewa Kowalska"); assert.equal(m.grossPence, 7 * 7.5 * 1350); assert.equal(m.reimbursementPence, 1845); assert.equal(e.grossPence, Math.round(4 * 9.5 * 1350) + Math.round(9.5 * 1350 * 1.5));
  no(await ruth.act("pay.move", { id: run, to: "approved" }), 409, /different person/);
  const s = await one("select id from shifts where status = 'finished' and worked_minutes = 450 limit 1"); no(await marcus.act("shift.approve", { id: s.id, workedMinutes: 450 }), 403); no(await priya.act("shift.approve", { id: s.id, workedMinutes: 400 }), 400); ok(await priya.act("shift.approve", { id: s.id, workedMinutes: 450 }));
  no(await colin.act("pay.move", { id: run, to: "approved" }), 409, /changed since/); ok(await ruth.act("pay.recalculate", { id: run })); ok(await colin.act("pay.move", { id: run, to: "approved" }));
  const csv = await ruth.get(`/api/files/payroll/${run}`); assert.match(csv.data, /Marcus Bell,60\.00,0\.00,810\.00,18\.45,0\.00/);
  const bp = (await ruth.get(`/api/files/payroll/${run}?format=brightpay`)).data; assert.match(bp, /^Employee first name,Employee surname,Employee works number,Payment 1 Description,Payment 1 Rate per hour,Payment 1 Number of normal hours/); assert.match(bp, /\nMarcus,Bell,[^,]*,Basic hours,13\.50,\d+\.\d\d/);
  const sage = (await ruth.get(`/api/files/payroll/${run}?format=sage`)).data; assert.match(sage, /^Employee Reference,Surname,Forename,Basic hours hours/); assert.match(sage, /\n[^,]*,Bell,Marcus,\d+\.\d\d/); assert.equal((await marcus.get(`/api/files/statement/${run}/me`)).status, 404);
  ok(await colin.act("pay.move", { id: run, to: "locked" })); const pdf = await fetch(`${base}/api/files/statement/${run}/me`, { headers: { cookie: marcus.cookie } }); assert.equal(pdf.status, 200); assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), "%PDF-"); assert.equal((await marcus.get(`/api/files/statement/${run}/${await who("Ewa Kowalska")}`)).status, 403);
  const again = ok(await ruth.act("pay.create", { from: day(-15), to: day(0) })).id; assert.equal((await one("select count(*)::int as n from pay_lines where pay_run_id = $1", [again])).n, 0);
});
await step("administration: only administrators, access ends at once", async () => { const input = { email: "New.Starter@harbour.example", displayName: "New Starter", role: "officer", siteIds: [dock] }; no(await priya.act("person.invite", input), 403); const id = ok(await ruth.act("person.invite", input)).id; const n = await login("harbour", "new.starter@harbour.example"); assert.equal((await n.get("/field")).status, 200); ok(await ruth.act("person.update", { id, displayName: "New Starter", role: "officer", siteIds: [dock], active: false })); assert.equal((await n.act("me.readAll", {})).status, 401); no(await ruth.act("person.update", { id: await who("Ruth Adeyemi"), displayName: "Ruth Adeyemi", role: "officer", active: true }), 409); });
await step("support access needs a code, works once, shows no content and is audited", async () => {
  const { code } = ok(await ruth.act("support.grant", { reason: "Email not arriving", hours: 1 })); const p = (n, i) => ops.call(`/api/platform/${n}`, i);
  no(await p("support.redeem", { code: "harbour/AAAA-AAAA-AAAA-AAAA" }), 404); const { href } = ok(await p("support.redeem", { code })); no(await p("support.redeem", { code }), 404);
  const page = await ops.get(href); assert.equal(page.status, 200); assert.ok(!/Ladder|Marcus|Forced shutter/.test(page.data)); assert.ok((await one("select count(*)::int as n from audit_events where action like 'support.%'")).n >= 3);
  await db.query("update support_grants set revoked_at = now()"); assert.equal((await ops.get(href)).status, 404);
});
await step("platform: company staff cannot reach it, and suspension shuts an organisation out", async () => { assert.equal((await ruth.call("/api/platform/org.create", {})).status, 404); assert.equal((await ruth.get("/platform")).status, 307); assert.equal((await ops.act("me.readAll", {})).status, 401); const made = ok(await ops.call("/api/platform/org.create", { legalName: "Third Example Ltd", slug: `third-${Date.now()}`, adminName: "Third Admin", adminEmail: "third@third.example" })).id; const north = (await alan.get("/office")).status; assert.equal(north, 200); const set = (status) => ops.call("/api/platform/org.update", { id: made, status, plan: "professional", modules: ["people"] }); ok(await set("suspended")); const t = await one("select slug from organisations where id = $1", [made]); const r = () => fetch(`${base}/api/session`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ dev: { org: t.slug, email: "third@third.example" } }) }); assert.equal((await r()).status, 403); ok(await set("active")); assert.equal((await r()).status, 200); });
await step("Theo is off until switched on, and only for people who have it", async () => { no(await priya.call("/api/theo", { question: "Who is working?" }), 403); no(await ruth.call("/api/theo", { question: "Who is working?" }), 503); });
await step("exports are recorded, and audit is for administrators", async () => { assert.match((await priya.get(`/api/export?what=records&from=${day(-30)}&to=${day(0)}`)).data, /Reference,Type/); assert.equal((await priya.get(`/api/export?what=audit&from=${day(-1)}&to=${day(0)}`)).status, 403); assert.equal((await ruth.get(`/api/export?what=audit&from=${day(-1)}&to=${day(0)}`)).status, 200); });
await step("live updates arrive without content and only for the right organisation", async () => { const listen = async (u) => { const c = new AbortController(), r = await fetch(`${base}/api/stream`, { headers: { cookie: u.cookie }, signal: c.signal }), seen = []; (async () => { try { for await (const x of r.body) seen.push(Buffer.from(x).toString()); } catch { /* closed */ } })(); return { seen, close: () => c.abort() }; }; const a = await listen(dean), b = await listen(alan); await new Promise((r) => setTimeout(r, 1500)); ok(await marcus.act("record.create", { id: randomUUID(), type: "incident", siteId: dock, title: "Secret title" })); await new Promise((r) => setTimeout(r, 800)); assert.match(a.seen.join(""), /data: records/); assert.ok(!a.seen.join("").includes("Secret")); assert.ok(!b.seen.join("").includes("records")); a.close(); b.close(); });
const job = async (name) => { const r = await fetch(`${base}/api/jobs/${name}`, { method: "POST", headers: { "x-job-secret": process.env.CRON_SECRET } }); assert.equal(r.status, 200, await r.clone().text()); return (await r.json()).totals; };
const bytesOf = async (u, path) => { const r = await fetch(base + path, { headers: { cookie: u.cookie } }); return { status: r.status, body: Buffer.from(await r.arrayBuffer()) }; };
const sha = (b) => createHash("sha256").update(b).digest("hex");
const upload = async (u, recordId, body, filename, mime, parentId) => { const id = randomUUID(), b = await u.act("evidence.begin", { id, recordId, parentId, filename, mime, size: body.length, sha256: sha(body) }); if (b.status !== 200) return { id, r: b }; ok(await u.call(b.data.upload.url, body, "PUT", b.data.upload.headers)); return { id, r: await u.call("/api/files/upload", { id, kind: "evidence" }) }; };
const unzip = (zip) => { const dir = mkdtempSync(path.join(tmpdir(), "bundle-")); writeFileSync(path.join(dir, "b.zip"), zip); execFileSync("unzip", ["-q", "b.zip"], { cwd: dir }); return { dir, read: (n) => readFileSync(path.join(dir, n)), names: execFileSync("unzip", ["-Z1", "b.zip"], { cwd: dir }).toString().trim().split("\n") }; };
let plan;
await step("exhibits are numbered, working copies keep the original, and only evidence managers make them", async () => {
  const pdf = await PDFDocument.create(); pdf.addPage([300, 300]); plan = Buffer.from(await pdf.save());
  assert.match((await one("select exhibit from evidence where id = $1", [ev])).exhibit, /^MB\/\d+$/);
  no((await upload(marcus, inc, plan, "x.pdf", "application/pdf", ev)).r, 403);
  const copy = await upload(priya, inc, plan, "covered.pdf", "application/pdf", ev); ok(copy.r); const row = await one("select exhibit, parent_id from evidence where id = $1", [copy.id]); assert.equal(row.parent_id, ev); assert.match(row.exhibit, /^MB\/\d+ copy 1$/);
  no((await upload(priya, inc, plan, "again.pdf", "application/pdf", copy.id)).r, 409, /original/); const page = (await priya.get(`/office/evidence/${ev}`)).data; assert.match(page, /covered\.pdf/); assert.match(page, /Working copy made/);
});
await step("the evidence bundle matches its own fingerprints, and a changed file stops it", async () => {
  assert.equal((await bytesOf(marcus, `/api/files/bundle/${inc}`)).status, 403); assert.equal((await bytesOf(alan, `/api/files/bundle/${inc}`)).status, 404);
  const { status, body } = await bytesOf(priya, `/api/files/bundle/${inc}`); assert.equal(status, 200); const z = unzip(body), sums = z.read("SHA256SUMS.txt").toString().trim().split("\n").map((l) => l.split("  "));
  assert.equal(sums.length, z.names.length - 1); for (const [want, name] of sums) assert.equal(sha(z.read(name)), want, name); assert.ok(z.names.some((n) => n.startsWith("originals/MB-"))); assert.ok(z.names.some((n) => n.startsWith("working copies/")));
  const key = (await one("select object_key from evidence where id = $1", [ev])).object_key, file = path.resolve(process.env.LOCAL_FILES ?? ".local-files", "evidence", key), good = readFileSync(file);
  chmodSync(file, 0o644); writeFileSync(file, Buffer.concat([good, Buffer.from("x")])); assert.equal((await bytesOf(priya, `/api/files/bundle/${inc}`)).status, 409);
  await db.query("update evidence set last_verified_at = null");
  const t = await job("integrity"); assert.equal(t.damaged, 1); assert.ok(t.checked >= 2); assert.ok((await one("select count(*)::int as n from notifications where title like '%integrity check' and person_id = $1", [await who("Ruth Adeyemi")])).n >= 1); writeFileSync(file, good); assert.equal((await job("integrity")).checked, 0, "checked again only after a week");
});
await step("a watermarked share carries a mark, and plain text cannot have one", async () => {
  const f = await upload(marcus, inc, plan, "plan.pdf", "application/pdf"), t = await upload(marcus, inc, Buffer.from("plain notes"), "notes.txt", "text/plain"), req = (targetId) => priya.act("share.request", { kind: "evidence", targetId, recipient: "Insurer", recipientEmail: "claims@insurer.example", reason: "Claim", days: 1, watermark: true });
  no(await req(t.id), 400, /watermark/); const l = ok(await tomasz.act("share.decide", { id: ok(await req(f.id)).id, to: "approved" })).link, token = l.split("/").pop(), cookie = await openAs(token, "claims@insurer.example");
  const r = await fetch(`${base}/api/files/share/${token}`, { headers: { cookie } }), got = Buffer.from(await r.arrayBuffer()); assert.equal(got.subarray(0, 5).toString(), "%PDF-"); assert.notEqual(sha(got), sha(plan)); assert.ok(got.length > plan.length);
  assert.equal((await shareCall(token, "code")).status, 200); assert.equal((await shareCall(token, "code")).status, 200); assert.equal((await shareCall(token, "code")).status, 429);
});
await step("a signed statement carries the declaration and cannot be changed, and records can be linked", async () => {
  const id = randomUUID(), make = (declaration) => marcus.act("record.create", { id, type: "statement", siteId: dock, title: "What I saw at Bay 2", body: "I saw the ladder.", declaration }); no(await make({ agree: true, name: "" }), 400, /full name/); const { reference } = ok(await make({ agree: true, name: "Marcus Bell" }));
  assert.match((await one("select body from records where id = $1", [id])).body, /liable to prosecution[\s\S]*Signed: Marcus Bell/); no(await priya.act("record.amend", { id, title: "What I saw at Bay 2", body: "Different.", reason: "Trying it" }), 409, /signed/);
  no(await marcus.act("record.link", { id: inc, reference }), 403); ok(await priya.act("record.link", { id: inc, reference: reference.toLowerCase() })); assert.ok((await priya.get(`/office/records/${id}`)).data.includes("Ladder left against wall"));
});
await step("intelligence stays shut until a reason is given, and searches are recorded", async () => {
  const id = randomUUID(), report = (grading) => tomasz.act("record.create", { id, type: "intelligence", siteId: dock, title: "Van seen three nights running", grading }); no(await report(), 400, /Grade/); ok(await marcus.act("record.create", { id: randomUUID(), type: "intelligence", siteId: dock, title: "Officer report", grading: { source: "2", information: "A", handling: "P" } })); const theirs = (await one("select id from records where title = 'Officer report'")).id;
  assert.ok(!(await tomasz.get(`/office/records/${theirs}`)).data.includes("Officer report")); assert.match((await tomasz.get("/office/registers/subject")).data, /Why do you need it/); no(await tomasz.act("item.create", { kind: "vehicle", data: { registration: "AB12 CDE", grounds: "Seen" }, expiresOn: day(30) }), 403, /Say why/);
  no(await tomasz.act("intel.open", { reason: "x" }), 400); no(await priya.act("intel.open", { reason: "I would like to look around" }), 403); ok(await tomasz.act("intel.open", { reason: "Reviewing vehicles near the dock" }));
  assert.ok((await tomasz.get(`/office/records/${theirs}`)).data.includes("2: Untested")); ok(await tomasz.act("item.create", { kind: "vehicle", data: { registration: "AB12 CDE", grounds: "Seen" }, expiresOn: day(30) })); assert.ok((await tomasz.get("/office/registers/vehicle?q=AB12")).data.includes("AB12 CDE")); assert.equal((await one("select count(*)::int as n from audit_events where action = 'intel.searched' and detail->>'text' = 'AB12'")).n >= 1, true);
});
await step("clearance needs a second administrator", async () => {
  const id = await who("Priya Nair"), x = await one("select display_name, job_title, role, site_ids from people where id = $1", [id]), med = (await one("select id from records where type = 'medical'")).id;
  ok(await ruth.act("person.update", { id, displayName: x.display_name, jobTitle: x.job_title, role: x.role, siteIds: x.site_ids, capabilities: ["medical.read"], active: true })); assert.equal((await priya.get(`/office/records/${med}`)).status, 404);
  const c = (await one("select id from clearance_requests where person_id = $1", [id])).id; no(await ruth.act("clearance.decide", { id: c, to: "approved" }), 403, /Another administrator/); no(await priya.act("clearance.decide", { id: c, to: "approved" }), 403); ok(await colin.act("clearance.decide", { id: c, to: "approved" })); assert.equal((await priya.get(`/office/records/${med}`)).status, 200);
  ok(await ruth.act("person.update", { id, displayName: x.display_name, jobTitle: x.job_title, role: x.role, siteIds: x.site_ids, capabilities: [], active: true })); assert.equal((await priya.get(`/office/records/${med}`)).status, 404, "taking it away needs only one");
});
await step("a No on patrol raises a site check, and codes can be made for every checkpoint", async () => {
  const c = await one("select id from items where kind = 'checkpoint' and title = 'Tank farm'"), scan = { id: randomUUID(), checkpointId: c.id, code: "tf2", method: "qr", answers: [{ q: "Is the gate locked?", yes: false }, { q: "Are the lights working?", yes: true }], note: "Padlock missing" };
  ok(await marcus.act("patrol.scan", scan)); ok(await marcus.act("patrol.scan", scan)); const made = (await db.query("select body from records where title = 'Problem at Tank farm'")).rows; assert.equal(made.length, 1); assert.equal(made[0].body, "Is the gate locked? No.\nPadlock missing");
  no(await marcus.act("patrol.codes", {}), 403); ok(await priya.act("patrol.codes", {})); assert.equal(Number((await one("select count(*)::int as n from items where kind = 'checkpoint' and coalesce(data->>'code', '') = ''")).n), 0); const tags = (await priya.get("/office/patrol-tags")).data; assert.match(tags, /<svg/); assert.match(tags, /TF2/); assert.equal((await marcus.get("/office/patrol-tags")).status === 200, false);
});
await step("briefings show who has read them, and changing one asks again", async () => {
  const b = await one("select id from items where kind = 'briefing'"), count = async () => /Read by (?:<!-- -->)?(\d+)/.exec((await priya.get(`/office/registers/briefing/${b.id}`)).data)?.[1]; ok(await marcus.act("briefing.read", { id: b.id })); ok(await marcus.act("briefing.read", { id: b.id })); assert.equal(await count(), "1");
  ok(await priya.act("item.update", { id: b.id, data: { subject: "Crane lift on Friday", detail: "Moved by a day." }, reason: "Date changed" })); assert.equal(await count(), "0");
});
await step("a discreet call for help tells the control room not to ring", async () => { const id = randomUUID(); ok(await marcus.act("record.create", { id, type: "assistance_request", siteId: dock, title: "Officer needs assistance", discreet: true })); assert.match((await dean.get("/control")).data, /do not call or radio/); assert.equal((await one("select title from notifications where person_id = $1 order by id desc limit 1", [await who("Dean Whitlock")])).title, "An officer needs discreet assistance: do not ring them"); ok(await dean.act("record.move", { id, to: "resolved", note: "Sent Ewa, all safe" })); });
await step("booking on keeps the distance from the site, and flags it without stopping anyone", async () => { const add = async () => (await one("insert into shifts (organisation_id, site_id, person_id, starts_at, ends_at) values ($1, $2, $3, now() - interval '1 minute', now() + interval '4 hours') returning id", [org, dock, await who("Marcus Bell")])).id, id = await add(); ok(await marcus.act("shift.start", { id, distance: 4200 })); assert.match((await priya.get("/office/shifts/attendance")).data, /4\.2 km/); await db.query("delete from shifts where id = $1", [id]); });
await step("screening cannot be cleared with a gap, or with history nobody has checked", async () => {
  const person = await who("Siobhan Doyle"), id = ok(await ruth.act("item.create", { kind: "screening", personId: person, data: { standard: "BS 7858", startedOn: "2026-06-01" } })).id, clear = () => ruth.act("item.move", { id, to: "cleared" }), add = (from, to) => ruth.act("screening.add", { itemId: id, from, to, activity: "Employment", detail: "Example employer" });
  no(await clear(), 409, /gap/); ok(await add("2020-01-01", "2023-12-31")); ok(await add("2024-03-01", "2026-06-01")); no(await clear(), 409, /a gap/); assert.match((await ruth.get(`/office/registers/screening/${id}`)).data, /not accounted for/); ok(await add("2024-01-01", "2024-02-29")); no(await clear(), 409, /not been checked/);
  for (const h of (await db.query("select id from screening_history where item_id = $1", [id])).rows) ok(await ruth.act("screening.mark", { itemId: id, id: h.id, to: "verified" })); no(await marcus.act("screening.add", { itemId: id, from: "2020-01-01", to: "2020-02-01", activity: "Other", detail: "xx" }), 404); ok(await clear()); no(await add("2020-01-01", "2020-01-02"), 409, /decided/);
});
await step("availability warns the planner, and leave shows the shifts it leaves empty", async () => {
  const m = await who("Marcus Bell"); ok(await marcus.act("item.create", { kind: "availability", data: { pattern: "Mondays only", days: ["Monday"], fromDate: day(200) } })); const tuesday = Array.from({ length: 7 }, (_, i) => day(201 + i)).find((x) => new Date(x).getUTCDay() === 2), s = (x = {}) => priya.act("shift.create", { siteId: dock, personId: m, date: tuesday, start: "09:00", end: "17:00", ...x });
  no(await s(), 409, /availability/); ok(await s({ reason: "Agreed with them by phone" })); const l = ok(await marcus.act("item.create", { kind: "leave", data: { leaveType: "Annual leave", startDate: tuesday, endDate: tuesday, hours: 8 } })).id, page = (await priya.get(`/office/registers/leave/${l}`)).data; assert.match(page, /Shifts in that time/); assert.match(page, /Find cover/); ok(await marcus.act("me.readAll", {}));
});
await step("pay: nights and weekends at the higher rate, and a warning below the minimum wage", async () => {
  const siobhan = await who("Siobhan Doyle"), rate = (x) => ruth.act("pay.rate", { scope: "Employee", personId: siobhan, hourly: "14.00", startsOn: "2026-01-01", ...x }); no(await rate({ nightMultiplier: "9" }), 400); ok(await rate({ nightMultiplier: "1.2", weekendMultiplier: "1.5" }));
  await db.query("insert into shifts (organisation_id, site_id, person_id, starts_at, ends_at, status, started_at, finished_at, worked_minutes) values ($1, $2, $3, '2026-09-04T18:00Z', '2026-09-05T06:00Z', 'approved', '2026-09-04T18:00Z', '2026-09-05T06:00Z', 720)", [org, plant, siobhan]);
  const run = async (from, to) => { const id = ok(await ruth.act("pay.create", { from, to })).id; return { id, line: (await one("select line from pay_lines where pay_run_id = $1 and person_id = $2", [id, siobhan])).line }; }, a = await run("2026-09-01", "2026-09-30");
  // Friday 19:00 to Saturday 07:00: 4 hours plain, 1 night hour, 7 weekend hours.
  assert.equal(a.line.grossPence, 4 * 1400 + 1680 + 7 * 2100); assert.equal(a.line.holidayHours, 1); assert.deepEqual(a.line.issues, []);
  await db.query("update pay_rates set hourly_pence = 1100 where person_id = $1", [siobhan]); assert.match((await run("2026-09-01", "2026-09-30")).line.issues[0].message, /National Living Wage of £12\.71/); await db.query("update pay_rates set hourly_pence = 900 where person_id = $1", [siobhan]); const low = await run("2026-09-01", "2026-09-30"); assert.equal(low.line.issues[0].severity, "blocking"); no(await colin.act("pay.move", { id: low.id, to: "approved" }), 409, /minimum wage/);
  await db.query("update pay_rates set hourly_pence = 1400 where person_id = $1", [siobhan]); ok(await ruth.act("pay.recalculate", { id: low.id })); ok(await colin.act("pay.move", { id: low.id, to: "approved" })); assert.match((await ruth.get(`/api/files/payroll/${low.id}?detail=1`)).data, /premium,Weekend hours,7\.00,14\.00,1\.5,147\.00/);
});
await step("clients: delivery against contract, and a regular report that still needs approval", async () => {
  const page = (await ruth.get("/office/delivery")).data; assert.match(page, /Eastgate Port Services/); assert.match(page, /short/); assert.equal((await priya.get("/office/delivery")).status, 404);
  const id = ok(await priya.act("report.schedule", { siteId: dock, recipient: "Eastgate Port", recipientEmail: "ops@eastgate.example", every: "week" })).id; assert.equal((await one("select extract(isodow from next_on)::int as d from report_schedules where id = $1", [id])).d, 1); await db.query("update report_schedules set next_on = date '2026-12-21' where id = $1", [id]);
  assert.equal((await job("daily")).reports, 1); assert.equal((await job("daily")).reports, 0); const s = await one("select id, label, status, requested_by from shares where recipient = 'Eastgate Port'"); assert.deepEqual([s.status, s.label], ["requested", "Eastgate Dock: 2026-12-14 to 2026-12-20"]); no(await priya.act("share.decide", { id: s.id, to: "approved" }), 403); ok(await priya.act("report.unschedule", { id }));
  assert.equal((await bytesOf(priya, `/api/files/assessor?from=${day(-30)}&to=${day(0)}`)).status, 403); const pack = await bytesOf(ruth, `/api/files/assessor?from=${day(-30)}&to=${day(0)}`); assert.equal(pack.status, 200); const z = unzip(pack.body); assert.equal(z.names.length, 7); assert.ok(!z.names.some((n) => /Example licence/.test(z.read(n).toString())));
});
await step("announcements show who has not acknowledged them, and a message can start a record", async () => {
  const a = (await one("select id from channels where kind = 'announcement'")).id, id = randomUUID(); ok(await priya.act("chat.send", { id, channelId: a, body: "Gate 3 closed all week", needsAck: true })); ok(await marcus.act("chat.ack", { messageId: id })); const page = (await ruth.get(`/office/messages/${a}`)).data; assert.match(page, /Not yet: [^<]*(<!-- -->)?[^<]*Ewa Kowalska/); assert.ok(!/Not yet: (<!-- -->)?[^<]*Marcus Bell/.test(page));
  assert.match((await priya.get(`/office/records/new?message=${id}`)).data, /Message from Priya Nair/); const d = ok(await marcus.act("chat.direct", { personId: await who("Ewa Kowalska") })).id, dm = randomUUID(); ok(await marcus.act("chat.send", { id: dm, channelId: d, body: "Private words" })); assert.equal((await ruth.get(`/office/records/new?message=${dm}`)).status, 404);
});
await step("quiet hours hold routine alerts only", async () => {
  const p = await who("Priya Nair"), e = await who("Marcus Bell"); await db.query("insert into push_subscriptions (endpoint, organisation_id, person_id, subscription) values ('https://push.example/1', $1, $2, '{}')", [org, p]);
  const m = { id: randomUUID(), channelId: ok(await marcus.act("chat.direct", { personId: p })).id, body: "Hello" }; ok(await marcus.act("chat.send", m)); const wait = Number((await one("select extract(epoch from next_attempt_at - created_at)::int as s from outbox where channel = 'push' and payload->>'title' = 'New message' order by id desc limit 1")).s), hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hourCycle: "h23" }).format(new Date())); assert.equal(wait > 60, hour >= 21 || hour < 7); await db.query("delete from push_subscriptions where person_id = $1", [p]); void e;
});
await step("limits on people and sites hold, and failed messages can be tried again but codes cannot", async () => {
  const set = (x) => ops.call("/api/platform/org.update", { id: org, status: "active", plan: "enterprise", modules: ["people", "compliance", "intelligence", "evidence", "documents", "clients", "payroll", "theo"], ...x }), n = (await one("select count(*)::int as n from people where active and role = 'officer'")).n; ok(await set({ seatLimit: n, siteLimit: "3" })); no(await ruth.act("person.invite", { email: "extra@harbour.example", displayName: "Extra Person", role: "officer" }), 409, /Your plan covers/); no(await ruth.act("site.save", { name: "Fourth site" }), 409, /3 active sites/); ok(await set({ seatLimit: "", siteLimit: null }));
  await db.query("update outbox set status = 'queued', attempts = 7, next_attempt_at = now() - interval '1 minute' where channel = 'email'"); await job("minute"); const left = await one("select count(*) filter (where payload <> '{}')::int as kept, count(*) filter (where payload->>'once' = 'true')::int as codes from outbox where status = 'failed'"); assert.ok(left.kept > 0); assert.equal(left.codes, 0); assert.match((await ruth.get("/office/settings")).data, /did not send/); ok(await ruth.act("messages.retry", {})); assert.equal((await one("select count(*)::int as n from outbox where status = 'failed' and payload <> '{}'")).n, 0);
});
await step("an organisation left half-made can be finished with the same code, once", async () => { const slug = `half-${Date.now()}`; await db.query("insert into organisations (legal_name, slug) values ('Half Made', $1)", [slug]); const make = () => ops.call("/api/platform/org.create", { legalName: "Now Whole Ltd", slug, adminName: "Half Admin", adminEmail: "half@half.example" }); ok(await make()); const o = await one("select legal_name, count(*) over ()::int as n from organisations where slug = $1", [slug]); assert.deepEqual([o.legal_name, o.n], ["Now Whole Ltd", 1]); no(await make(), 409, /taken/); });
await step("new organisations start with posts that need a guard at all times", async () => { const a = ok(await ops.call("/api/platform/org.create", { legalName: "Fourth Example Ltd", slug: `fourth-${Date.now()}`, adminName: "Fourth Admin", adminEmail: "fourth@fourth.example" })).id; assert.equal((await one("select settings->>'permanentPresence' as v from organisations where id = $1", [a])).v, "true"); });
await step("plans count officers only, new companies start on a trial without intelligence, and an empty limit means the plan's allowance", async () => {
  const set = (x) => ops.call("/api/platform/org.update", { id: org, status: "active", plan: "enterprise", modules: ["people", "compliance", "intelligence", "evidence", "documents", "clients", "payroll", "theo"], ...x });
  const officers = (await one("select count(*)::int as n from people where active and role = 'officer'")).n;
  ok(await set({ seatLimit: officers, siteLimit: null }));
  no(await ruth.act("person.invite", { email: "one-more@harbour.example", displayName: "One More", role: "officer" }), 409, /active officers/);
  ok(await ruth.act("person.invite", { email: "office-only@harbour.example", displayName: "Office Only", role: "supervisor" }));
  ok(await set({ seatLimit: "", siteLimit: null })); assert.equal((await one("select seat_limit from organisations where id = $1", [org])).seat_limit, 500);
  no(await ops.call("/api/platform/org.update", { id: org, status: "active", plan: "standard", modules: [], seatLimit: null, siteLimit: null }), 400);
  const fresh = ok(await ops.call("/api/platform/org.create", { legalName: "Fifth Example Ltd", slug: `fifth-${Date.now()}`, adminName: "Fifth Admin", adminEmail: "fifth@fifth.example" })).id;
  assert.deepEqual(await one("select plan, seat_limit, 'intelligence' = any(modules) as intel from organisations where id = $1", [fresh]), { plan: "trial", seat_limit: 50, intel: false });
  assert.match((await ruth.get("/office/settings")).data, /Enterprise(<!-- -->)? plan/);
});
await step("profit by contract: hours at the charge rate against pay plus employer costs, for people allowed to see pay", async () => {
  const d = day(-120), me = await who("Marcus Bell");
  await db.query("update organisations set settings = settings || '{\"onCostPercent\": 20}' where id = $1", [org]);
  const id = (await one("insert into shifts (organisation_id, site_id, person_id, starts_at, ends_at, status, started_at, finished_at, worked_minutes, break_minutes) values ($1, $2, $3, ($4::date + time '09:00') at time zone 'Europe/London', ($4::date + time '19:00') at time zone 'Europe/London', 'finished', ($4::date + time '09:00') at time zone 'Europe/London', ($4::date + time '19:00') at time zone 'Europe/London', 600, 0) returning id", [org, dock, me, d])).id;
  const page = (await ruth.get(`/office/profit?from=${d}&to=${d}`)).data;
  // 10 hours at £19.50 is £195.00. Pay at £13.50 is £135.00, plus 20% is £162.00. Margin £33.00, 16.9%.
  for (const s of ["£195.00", "£162.00", "£33.00", "16.9%", "not invoiced"]) assert.ok(page.includes(s), s);
  for (const u of [marcus, dean]) assert.notEqual((await u.get("/office/profit")).status, 200);
  await db.query("delete from shifts where id = $1", [id]); await db.query("update organisations set settings = settings - 'onCostPercent' where id = $1", [org]);
});
await step("patrol rounds: each window is judged once it is over, a missed one tells the site's supervisors, and officers see what is due", async () => {
  const hour = (await one("select date_trunc('hour', now()) as h")).h, from = new Date(hour.getTime() - 3 * 3_600_000);
  await db.query("delete from patrol_scans where site_id = $1 and scanned_at >= $2", [dock, from]);
  const round = (await one("insert into items (organisation_id, kind, reference, title, site_id, status, data, created_at, created_by) values ($1, 'patrol_round', 'RND-TEST-1', 'Hourly patrol', $2, 'active', $3, $4, $5) returning id", [org, dock, { name: "Hourly patrol", every: "1 hour", from: "00:00", to: "00:00", grace: 0 }, from, await who("Priya Nair")])).id;
  const points = (await db.query("select id from items where kind = 'checkpoint' and status = 'active' and site_id = $1", [dock])).rows;
  for (const c of points) await db.query("insert into patrol_scans (id, organisation_id, checkpoint_id, site_id, person_id, scanned_at) values (gen_random_uuid(), $1, $2, $3, $4, $5)", [org, c.id, dock, await who("Marcus Bell"), new Date(from.getTime() + 20 * 60_000)]);
  const job = () => fetch(`${base}/api/jobs/minute`, { method: "POST", headers: { "x-job-secret": process.env.CRON_SECRET } });
  assert.equal((await job()).status, 200); assert.equal((await job()).status, 200);
  const w = (await db.query("select status, done, needed from patrol_windows where round_id = $1 order by starts_at", [round])).rows;
  assert.deepEqual(w.map((x) => x.status), ["done", "missed", "missed"], "judged once each, in order");
  assert.equal(w[0].done, points.length);
  assert.equal((await one("select count(*)::int as n from notifications where person_id = $1 and title like 'Patrol missed at Eastgate Dock: Hourly patrol%'", [await who("Priya Nair")])).n, 2);
  assert.match((await priya.get("/office/patrols")).data, /Hourly patrol/);
  assert.match((await marcus.get("/field/patrol")).data, /Hourly patrol/);
  await db.query("delete from patrol_windows where round_id = $1", [round]); await db.query("update items set status = 'closed' where id = $1", [round]);
});
await step("forms: a supervisor builds one, an officer fills it in, problems go to supervisors, and bad or missing answers are refused", async () => {
  const questions = [{ q: "Is the fire door shut?", type: "yesno", pass: "yes" }, { q: "Plant room temperature", type: "number", min: 5, max: 30, unit: "°C" }, { q: "Alarm panel", type: "choice", options: ["Normal", "Fault"], fail: ["Fault"] }, { q: "Notes", type: "text", required: false }];
  no(await marcus.act("form.template", { name: "Night check", questions }), 403);
  const t = ok(await priya.act("form.template", { name: "Night check", siteIds: [dock], questions })).id;
  no(await priya.act("form.template", { name: "night check", questions }), 409, /already a form/);
  assert.match((await marcus.get("/field/report")).data, /Night check/);
  assert.equal((await marcus.get(`/field/form/${t}`)).status, 200);
  const send = (answers, id = randomUUID()) => marcus.act("record.create", { id, type: "form_submission", siteId: dock, title: "Night check", form: { templateId: t, answers } });
  no(await send([{ q: "Is the fire door shut?", a: "Yes" }, { q: "Alarm panel", a: "Normal" }]), 400, /Plant room temperature/);
  no(await send([{ q: "Is the fire door shut?", a: "Yes" }, { q: "Plant room temperature", a: "warm" }, { q: "Alarm panel", a: "Normal" }]), 400, /Check the answer/);
  const id = randomUUID();
  ok(await send([{ q: "Is the fire door shut?", a: "No" }, { q: "Plant room temperature", a: "34" }, { q: "Alarm panel", a: "Normal" }], id));
  const r = await one("select priority, data->'form' as form from records where id = $1", [id]);
  assert.equal(r.priority, "high"); assert.deepEqual(r.form.problems.map((x) => x.why), ["Expected Yes", "Above 30 °C"]);
  assert.equal((await one("select count(*)::int as n from notifications where person_id = $1 and title = 'Night check: 2 problems found'", [await who("Priya Nair")])).n, 1);
  assert.match((await priya.get(`/office/records/${id}`)).data, /Expected Yes/);
});
await step("the client sees hours and patrols against the contract, the forms shared with them, and signs one off once; the site log only if the company shares it", async () => {
  const t = (await one("select id from form_templates where name = 'Night check'")).id;
  await db.query("update form_templates set client_visible = true where id = $1", [t]);
  const sent = (await one("select id from records where type = 'form_submission' and data->'form'->>'templateId' = $1 order by created_at desc limit 1", [t])).id;
  const contract = await one("select data->>'client' as client from items where kind = 'contract' and status = 'active' and site_id = $1 limit 1", [dock]), client = await one("select id from items where kind = 'client' and lower(title) = lower($1)", [contract.client]);
  const user = (await one("insert into client_users (organisation_id, client_id, name, email, site_ids, see_invoices, status, requested_by) values ($1, $2, 'Owen Proof', 'owen@proof.example', $3, false, 'active', $4) returning id", [org, client.id, [dock], await who("Ruth Adeyemi")])).id;
  await db.query("insert into client_codes (organisation_id, client_user_id, code_hash, expires_at) values ($1, $2, $3, now() + interval '10 minutes')", [org, user, createHash("sha256").update(user + "246810").digest("hex")]);
  const open = await fetch(`${base}/api/client/open`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ org: "harbour", email: "owen@proof.example", code: "246810" }) });
  assert.equal(open.status, 200); const owen = as(open.headers.get("set-cookie").split(";")[0]);
  const page = (await owen.get("/client")).data;
  for (const s of ["Service delivered", "Hours worked", "Patrols", "Night check", "Expected Yes"]) assert.ok(page.includes(s), s);
  assert.ok(!page.includes("Site log"), "not shared unless the company says so");
  const sign = (id) => fetch(`${base}/api/client/signoff`, { method: "POST", headers: { "content-type": "application/json", origin: base, cookie: owen.cookie }, body: JSON.stringify({ id, note: "Seen, thanks" }) });
  assert.equal((await sign(sent)).status, 200); assert.equal((await sign(sent)).status, 409);
  assert.equal((await one("select data->'form'->'signedOff'->>'by' as by from records where id = $1", [sent])).by, `Owen Proof, ${(await one("select title from items where id = $1", [client.id])).title}`);
  const hidden = (await one("select id from records where type = 'incident' limit 1")).id; assert.equal((await sign(hidden)).status, 404);
  await db.query("update organisations set settings = settings || '{\"clientSeesLog\": true}' where id = $1", [org]);
  assert.ok((await owen.get("/client")).data.includes("Site log"));
  await db.query("update organisations set settings = settings - 'clientSeesLog' where id = $1", [org]);
  await db.query("delete from client_sessions where client_user_id = $1", [user]); await db.query("update client_users set status = 'stopped' where id = $1", [user]);
});
await step("a site's pay rate is used for shifts at that site, alongside the person's usual rate at other sites", async () => {
  const ewa = await who("Ewa Kowalska"), plant = (await one("select id from sites where name = 'Fenner Plant'")).id, d1 = day(-44), d2 = day(-43);
  no(await priya.act("pay.rate", { scope: "Site", siteId: dock, hourly: "15.00", startsOn: day(-60) }), 403);
  ok(await ruth.act("pay.rate", { scope: "Site", siteId: dock, hourly: "15.00", startsOn: day(-60) }));
  const shift = async (site, d) => (await one("insert into shifts (organisation_id, site_id, person_id, starts_at, ends_at, status, started_at, finished_at, worked_minutes, break_minutes) values ($1, $2, $3, ($4::date + time '10:00') at time zone 'Europe/London', ($4::date + time '14:00') at time zone 'Europe/London', 'approved', ($4::date + time '10:00') at time zone 'Europe/London', ($4::date + time '14:00') at time zone 'Europe/London', 240, 0) returning id", [org, site, ewa, d])).id;
  const ids = [await shift(dock, d1), await shift(plant, d2)];
  const run = ok(await ruth.act("pay.create", { from: d1, to: d2 })).id, l = (await one("select line from pay_lines where pay_run_id = $1 and person_id = $2", [run, ewa])).line;
  const basic = l.elements.filter((e) => e.code === "regular").map((e) => e.ratePence).sort();
  assert.deepEqual(basic, [1350, 1500], "one shift at the site rate, one at the usual rate");
  await db.query("delete from pay_lines where pay_run_id = $1", [run]); await db.query("delete from pay_runs where id = $1", [run]); await db.query("delete from shifts where id = any($1::uuid[])", [ids]); await db.query("update pay_rates set active = false where scope = 'Site'");
});
await step("public applications become applicants with their referees; references are emailed, answered once, and chased", async () => {
  const apply = (body) => fetch(`${base}/api/apply`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify(body) });
  const form = { org: "harbour", role: "Security officer", firstName: "Amira", lastName: "Hollis", email: "amira@apply.example", phone: "07700 900123", rightToWork: "Yes", consent: true, referees: [{ name: "Grace Lowe", email: "grace@ref.example", organisation: "Bay Guarding", relationship: "Line manager", from: "2023-01-01", to: "2025-06-30" }] };
  assert.equal((await apply(form)).status, 409, "not until the company opens applications");
  assert.match((await fetch(`${base}/apply?org=harbour`).then((r) => r.text())), /not taking applications/);
  await db.query("update organisations set settings = settings || '{\"applyOpen\": true}' where id = $1", [org]);
  assert.equal((await apply({ ...form, website: "spam" })).status, 400);
  assert.equal((await apply({ ...form, consent: false })).status, 400);
  assert.equal((await apply(form)).status, 200);
  const amira = await one("select id, stage, active from people where email = 'amira@apply.example'");
  assert.deepEqual([amira.stage, amira.active], ["applicant", false]);
  const ref = await one("select id, status from items where kind = 'reference' and person_id = $1", [amira.id]); assert.equal(ref.status, "to_request");
  assert.equal((await one("select count(*)::int as n from items where kind = 'application' and person_id = $1", [amira.id])).n, 1);
  assert.equal((await one("select count(*)::int as n from notifications where person_id = $1 and title = 'New job application: Amira Hollis'", [await who("Ruth Adeyemi")])).n, 1);
  no(await marcus.act("reference.send", { id: ref.id }), 403);
  no(await priya.act("reference.send", { id: ref.id }), 404, /not found/i);
  ok(await ruth.act("reference.send", { id: ref.id }));
  const mail = (await one("select payload from outbox where payload->>'to' = 'grace@ref.example' order by created_at desc limit 1")).payload, token = mail.link.split("/reference/")[1];
  assert.match(mail.subject, /Reference request for Amira Hollis/);
  assert.match((await fetch(`${base}/reference/${token}`).then((r) => r.text())), /A reference for (<!-- -->)?Amira Hollis/);
  await db.query("update reference_requests set sent_at = now() - interval '4 days' where item_id = $1", [ref.id]);
  assert.equal((await fetch(`${base}/api/jobs/daily`, { method: "POST", headers: { "x-job-secret": process.env.CRON_SECRET } })).status, 200);
  assert.equal((await one("select reminders from reference_requests where item_id = $1 and answered_at is null and expires_at > now()", [ref.id])).reminders, 1);
  const fresh = (await one("select payload from outbox where payload->>'to' = 'grace@ref.example' order by created_at desc limit 1")).payload.link.split("/reference/")[1];
  assert.notEqual(fresh, token); assert.match((await fetch(`${base}/reference/${token}`).then((r) => r.text())), /This link does not work/, "the old link stops when a reminder goes");
  const answer = (t) => fetch(`${base}/api/reference`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ token: t, knewThem: "Yes", from: "2023-01-01", to: "2025-06-30", role: "Security officer", reasonLeft: "Moved away", wouldReemploy: "Yes", name: "Grace Lowe", position: "Operations manager", confirm: true }) });
  assert.equal((await answer(fresh)).status, 200); assert.equal((await answer(fresh)).status, 410);
  const done = await one("select status, data->'answer'->>'signedBy' as by from items where id = $1", [ref.id]); assert.deepEqual([done.status, done.by], ["received", "Grace Lowe"]);
  assert.equal((await one("select count(*)::int as n from notifications where person_id = $1 and title = 'Reference received for Amira Hollis'", [await who("Ruth Adeyemi")])).n, 1);
  assert.match((await ruth.get(`/office/registers/reference/${ref.id}`)).data, /Operations manager/);
  await db.query("update organisations set settings = settings - 'applyOpen' where id = $1", [org]);
});
await step("officers see their holiday this year: entitlement, approved, waiting and left", async () => {
  const page = (await marcus.get("/field/me")).data; assert.match(page, /Your holiday/); assert.match(page, /left to book/);
});
await step("every page opens for the people who should see it", async () => {
  const kinds = [...new Set((await db.query("select kind from items")).rows.map((r) => r.kind))].filter((k) => !["leave", "vehicle"].includes(k)); const bad = [];
  const look = async (u, paths) => { for (const at of paths) { const r = await u.get(at); if (r.status !== 200) bad.push(`${at} ${r.status}`); } };
  const doc = (await one("select id from documents")).id, item = await one("select id, kind from items where kind = 'licence'"), run = (await one("select id from pay_runs limit 1")).id;
  await look(marcus, ["/field", "/field/report", "/field/report/incident", "/field/report/statement", `/field/records/${inc}`, "/field/shifts", "/field/patrol", "/field/messages", "/field/me", `/field/documents/${doc}`]);
  await look(ruth, ["/office", "/office/forms", "/office/patrols", "/office/profit", "/apply?org=harbour", "/office/records", "/office/records?type=incident&status=pending&q=shutter", "/office/records/new", `/office/records/${inc}`, "/office/shifts", "/office/shifts?view=month", "/office/shifts?by=site&kind=night&team=Red", "/office/shifts/build", "/office/shifts/open", "/office/shifts/coverage", "/office/shifts/attendance", "/office/shifts/problems", "/office/shifts/setup", "/office/people", `/office/people/${await who("Marcus Bell")}`, "/office/evidence", `/office/evidence/${ev}`, "/office/documents", `/office/documents/${doc}`, "/office/sharing", "/office/messages", "/office/reports", `/office/reports?site=${dock}`, "/office/payroll", `/office/payroll/${run}`, "/office/theo", "/office/settings", "/office/audit", "/office/notifications", "/office/delivery", "/office/patrol-tags", "/office/readiness", "/office/records/new?type=statement", "/office/records/new?type=intelligence", "/control", `/office/registers/${item.kind}/${item.id}`, ...kinds.map((k) => `/office/registers/${k}`)]);
  await look(ops, ["/platform", `/platform/org/${org}`]); assert.deepEqual(bad, []);
  for (const at of ["/office/settings", "/office/audit", "/office/payroll", "/office/registers/subject"]) assert.equal((await priya.get(at)).status, 404, at);
});
await db.end();
finish();
process.exit();
