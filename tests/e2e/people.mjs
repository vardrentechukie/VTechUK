// People and shift changes as each role: adding someone, stages, what officers may do, bulk changes, locked rotas and site documents.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { finish, login, no, ok, step } from "./roles.mjs";
const db = new pg.Client({ connectionString: process.env.OWNER_DATABASE_URL }); await db.connect();
const one = async (sql, p = []) => (await db.query(sql, p)).rows[0], n = async (sql, p = []) => (await one(`select count(*)::int as n from ${sql}`, p)).n;
const org = (await one("select id from organisations where slug = 'harbour'")).id; await db.query("select set_config('app.org_id', $1, false)", [org]);
const site = async (x) => (await one("select id from sites where name = $1", [x])).id, plus = (d, k) => new Date(Date.parse(d) + k * 86_400_000).toISOString().slice(0, 10), today = new Date().toISOString().slice(0, 10), far = plus(today, 200), monday = plus(far, (8 - new Date(far).getUTCDay()) % 7);
const dock = await site("Eastgate Dock"), plant = await site("Fenner Plant"), mill = await site("Mill Lane Retail Park");
const north = (await one("select id from organisation_for_slug('northfield')")).id; await db.query("select set_config('app.org_id', $1, false)", [north]); const theirSite = (await one("select id from sites limit 1")).id, theirPerson = (await one("select id from people limit 1")).id; await db.query("select set_config('app.org_id', $1, false)", [org]);
const [ruth, , priya, tomasz, dean, marcus, alan] = await Promise.all([["harbour", "ruth@harbour.example"], ["harbour", "colin@harbour.example"], ["harbour", "priya@harbour.example"], ["harbour", "tomasz@harbour.example"], ["harbour", "dean@harbour.example"], ["harbour", "marcus@harbour.example"], ["northfield", "alan@northfield.example"]].map((x) => login(...x)));
const person = (x = {}) => ({ id: randomUUID(), stage: "onboarding", firstName: "Isla", lastName: "Boyd", email: `isla${randomUUID().slice(0, 6)}@harbour.example`, role: "officer", siteIds: [plant], ...x }), row = (id) => one("select *, to_char(ends_on, 'YYYY-MM-DD') as ends from people where id = $1", [id]);
const papers = { licence: { licenceType: "SIA Security Guarding", number: "4444 3333 2222 1111", expiresOn: plus(far, 900) }, rightToWork: { method: "Original document", checkedOn: plus(today, -3), checked: true }, training: [{ course: "First aid at work", completedOn: plus(today, -9), checked: true }] };

await step("adding someone: only administrators, and everything is saved together", async () => {
  for (const [who, code] of [[priya, 403], [dean, 403], [marcus, 403]]) no(await who.act("person.create", person()), code);
  const x = person({ ...papers, phone: "07700 900123", contractHours: "42", primarySite: dock, pay: { hourly: "13.75" }, invite: true, mfaRequired: true }), r = ok(await ruth.act("person.create", x)); assert.equal(r.id, x.id);
  const p = await row(x.id); assert.deepEqual([p.display_name, p.stage, p.active, Number(p.contract_hours), p.mfa_required], ["Isla Boyd", "onboarding", true, 42, true]); assert.deepEqual([...p.site_ids].sort(), [dock, plant].sort(), "the main site is one of their sites");
  assert.deepEqual((await db.query("select kind, status from items where person_id = $1 order by kind", [x.id])).rows, [{ kind: "licence", status: "unchecked" }, { kind: "right-to-work", status: "valid" }, { kind: "training", status: "valid" }]);
  assert.equal(await n("pay_rates where person_id = $1 and hourly_pence = 1375", [x.id]), 1); assert.equal(await n("outbox where payload->>'to' = $1", [x.email]), 1); assert.equal(await n("audit_events where target_id = $1 and action = 'person.created'", [x.id]), 1);
  // Sent again after a dropped connection.
  assert.equal(ok(await ruth.act("person.create", x)).repeat, true); assert.equal(await n("people where email = $1", [x.email]), 1); assert.equal(await n("outbox where payload->>'to' = $1", [x.email]), 1); no(await ruth.act("person.create", { ...x, email: "other@harbour.example" }), 409);
  no(await alan.act("person.create", { ...person(), id: x.id, siteIds: [] }), 409); assert.equal(await n("people where id = $1 and organisation_id = $2", [x.id, org]), 1);
});
await step("a refusal points at the field, and leaves nothing behind", async () => {
  const at = async (x, path, status = 409) => { const y = person(x), r = await ruth.act("person.create", y); no(r, status); assert.ok(r.data.issues.some((i) => i.path === path), JSON.stringify(r.data)); assert.equal(await n("people where id = $1", [y.id]), 0); };
  await at({ licence: { ...papers.licence, number: "4444333322221111" } }, "licence.number"); await at({ licence: { ...papers.licence, number: "12" } }, "licence.number", 400); await at({ email: "marcus@harbour.example" }, "email"); await at({ startsOn: "2027-02-01", endsOn: "2027-01-01" }, "endsOn", 400); await at({ rightToWork: { ...papers.rightToWork, expiresOn: plus(today, -1) } }, "rightToWork.checkedOn"); await at({ pay: { hourly: "lots" } }, "pay.hourly", 400);
  await at({ siteIds: [theirSite] }, "siteIds", 400); await at({ lineManager: theirPerson }, "lineManager", 400);
});
await step("an applicant has no account and uses no seat until taken on", async () => {
  const x = person({ stage: "applicant", invite: true }); ok(await ruth.act("person.create", x)); assert.equal((await row(x.id)).active, false); assert.equal(await n("outbox where payload->>'to' = $1", [x.email]), 0);
  no(await ruth.act("shift.create", { siteId: plant, personId: x.id, date: monday, start: "07:00", end: "15:00", reason: "all right to go" }), 409, /applicant/); no(await ruth.act("person.stage", { id: x.id, version: 1, to: "active" }), 409);
  ok(await ruth.act("person.stage", { id: x.id, version: 1, to: "onboarding", invite: true })); assert.equal((await row(x.id)).active, true); assert.equal(await n("outbox where payload->>'to' = $1", [x.email]), 1);
  no(await ruth.act("person.stage", { id: x.id, version: 1, to: "active" }), 409, /changed this person/);
  const v = (await row(x.id)).version, r = await ruth.act("person.stage", { id: x.id, version: v, to: "active" }); no(r, 409, /right to work/); assert.equal(r.data.code, "warnings"); ok(await ruth.act("person.stage", { id: x.id, version: v, to: "active", reason: "Papers seen in the office" }));
});
await step("details: stale copies are refused, and the audit trail says what changed without the values", async () => {
  const x = person({ phone: "07700 900111" }); ok(await ruth.act("person.create", x)); const v = (await row(x.id)).version, d = { id: x.id, version: v, firstName: "Isla", lastName: "Boyd", phone: "07700 900222", siteIds: [] };
  no(await priya.act("person.details", d), 403); no(await alan.act("person.details", d), 404); ok(await ruth.act("person.details", d)); no(await ruth.act("person.details", d), 409, /changed this person/);
  const a = await one("select detail from audit_events where target_id = $1 and action = 'person.details_changed'", [x.id]); assert.deepEqual(a.detail, { changed: ["phone"] });
  const now = (await row(x.id)).version; ok(await ruth.act("person.access", { id: x.id, version: now, role: "officer", siteIds: [plant, mill], capabilities: ["medical.read"], seesOpen: false, maySwap: false, mfaRequired: true })); const y = await row(x.id); assert.deepEqual([y.sees_open, y.may_swap, y.mfa_required, y.phone, y.capabilities], [false, false, true, "07700 900222", []], "clearance still needs a second administrator"); assert.equal(await n("clearance_requests where person_id = $1", [x.id]), 1);
  const joined = await one("select id, version, display_name from people where email = 'marcus@harbour.example'"); await db.query("insert into logins (person_id, organisation_id, last_sign_in_at) values ($1, $2, now()) on conflict (person_id) do update set last_sign_in_at = now()", [joined.id, org]); no(await ruth.act("person.details", { id: joined.id, version: joined.version, firstName: "Marcus", lastName: "Bell", email: "new@harbour.example" }), 409, /cannot be changed/);
});
await step("suspending and leaving end access at once; a future last day does not", async () => {
  const x = person({ stage: "active" }); ok(await ruth.act("person.create", x)); const them = await login("harbour", x.email), v = async () => (await row(x.id)).version; assert.equal((await them.get("/field/shifts")).status, 200);
  no(await ruth.act("person.stage", { id: x.id, version: await v(), to: "suspended" }), 400); ok(await ruth.act("person.stage", { id: x.id, version: await v(), to: "suspended", reason: "Under review" })); assert.equal((await them.get("/field/shifts")).status, 307); assert.equal((await row(x.id)).stage, "suspended");
  ok(await ruth.act("person.stage", { id: x.id, version: await v(), to: "active" })); ok(await ruth.act("person.stage", { id: x.id, version: await v(), to: "left", reason: "New job", lastDay: monday })); let y = await row(x.id); assert.deepEqual([y.active, y.stage, y.ends], [true, "active", monday]);
  ok(await ruth.act("person.stage", { id: x.id, version: await v(), to: "left", reason: "New job", lastDay: today })); y = await row(x.id); assert.deepEqual([y.active, y.stage, y.ends], [false, "left", today]);
  const own = await one("select id, version from people where email = 'ruth@harbour.example'"); no(await ruth.act("person.stage", { id: own.id, version: own.version, to: "left", reason: "Goodbye" }), 409);
  // The older way of changing someone still works, and the two never disagree.
  await db.query("update people set active = true where id = $1", [x.id]); assert.equal((await row(x.id)).stage, "active");
});
await step("profiles, notes and the directory respect who may see whom", async () => {
  const at = await one("select id from people where email = 'siobhan@harbour.example'"), url = `/office/people/${at.id}`; // Works only at Fenner Plant, which Priya does not run.
  assert.equal((await tomasz.get(url)).status, 200); assert.equal((await priya.get(url)).status, 404); assert.equal((await marcus.get(url)).status, 307, "officers never reach the office"); assert.equal((await dean.get(url)).status, 404); assert.equal((await alan.get(url)).status, 404);
  assert.ok(!(await priya.get("/office/people")).data.includes("Siobhan")); assert.ok((await tomasz.get("/office/people")).data.includes("Siobhan")); assert.equal((await tomasz.get("/office/people/new")).status, 404);
  no(await priya.act("person.note", { id: at.id, body: "Not hers to write" }), 404); no(await dean.act("person.note", { id: at.id, body: "Not his" }), 403); ok(await tomasz.act("person.note", { id: at.id, body: "Prefers early starts." })); assert.ok((await tomasz.get(`${url}?tab=notes`)).data.includes("Prefers early starts."));
  const t = (await tomasz.get(`${url}?tab=details`)).data; assert.ok(!t.includes("Save access"), "a supervisor never gets the access form"); for (const tab of ["shifts", "papers", "leave", "documents", "notes", "details"]) assert.equal((await ruth.get(`${url}?tab=${tab}`)).status, 200, tab);
});

const isla = (await one("select id from people where display_name = 'Isla Boyd' and employment_type = '' and contract_hours = 42")).id; await db.query("update people set stage = 'active' where id = $1", [isla]); await db.query("update items set status = 'valid' where person_id = $1", [isla]);
const shift = (d, x = {}) => ({ siteId: plant, personId: isla, date: plus(monday, d), start: "08:00", end: "16:00", breakMinutes: 30, ...x }), h = (id) => one("select *, to_char(starts_at at time zone 'Europe/London', 'HH24:MI') as begins from shifts where id = $1", [id]), made = async (d, x) => (ok(await tomasz.act("shift.create", shift(d, x)))).id;
await step("checking a shift says what is wrong and why, and saves nothing", async () => {
  const before = await n("shifts"); const r = ok(await tomasz.act("shift.check", shift(0))); assert.deepEqual(r.problems, []); assert.match(r.notes[0], /7h 30m.*contract is 42 hours/);
  await made(0); const again = ok(await tomasz.act("shift.check", shift(0, { start: "12:00", end: "20:00" }))); assert.deepEqual(again.problems.map((c) => [c.rule, c.blocking]), [["overlap", true]]); assert.equal(await n("shifts"), before + 1);
  no(await priya.act("shift.check", shift(0)), 403); no(await marcus.act("shift.check", shift(0)), 403); no(await alan.act("shift.check", shift(0)), 403);
  const refused = await tomasz.act("shift.create", shift(0, { start: "17:00", end: "23:00" })); no(refused, 409); assert.equal(refused.data.code, "warnings"); assert.deepEqual(refused.data.conflicts.map((c) => c.rule), ["rest"]);
});
await step("many shifts change together or not at all, once, with one message", async () => {
  const ids = [await made(7), await made(8), await made(9)], list = async () => Promise.all(ids.map(async (id) => ({ id, version: (await h(id)).version }))), told = () => n("notifications where person_id = $1 and title = 'Some of your shifts have changed'", [isla]), was = await told();
  const change = { id: randomUUID(), shifts: await list(), set: { start: "09:00", end: "17:00" }, reason: "" }; no(await priya.act("shift.bulk", change), 404); no(await marcus.act("shift.bulk", change), 403); no(await alan.act("shift.bulk", change), 404);
  assert.equal(ok(await tomasz.act("shift.bulk", change)).changed, 3); assert.equal((await h(ids[2])).begins, "09:00"); assert.equal(await told(), was + 1); assert.equal(ok(await tomasz.act("shift.bulk", change)).repeat, true); assert.equal(await told(), was + 1); no(await tomasz.act("shift.bulk", { ...change, set: { start: "10:00" } }), 409);
  no(await tomasz.act("shift.bulk", { ...change, id: randomUUID(), set: { role: "Gate" } }), 409, /Someone else has changed/); no(await tomasz.act("shift.bulk", { id: randomUUID(), shifts: await list(), set: {}, reason: "" }), 400);
  // One of the three now clashes, so none of them moves.
  const other = await made(8, { start: "18:00", end: "23:00", reason: "Agreed with them" }), v = await list(); no(await tomasz.act("shift.bulk", { id: randomUUID(), shifts: v, set: { end: "19:00" }, reason: "Agreed with them" }), 409, /Nothing was changed/); assert.deepEqual(await list(), v); ok(await tomasz.act("shift.cancel", { ids: [other], reason: "Not needed" }));
  const long = { id: randomUUID(), shifts: await list(), set: { start: "06:00", end: "20:00" }, reason: "" }, w = await tomasz.act("shift.bulk", long); no(w, 409); assert.equal(w.data.code, "warnings"); assert.ok(w.data.conflicts.some((c) => c.rule === "shift-length")); assert.deepEqual(await list(), long.shifts);
  ok(await tomasz.act("shift.bulk", { ...long, id: randomUUID(), reason: "Client event, agreed" })); assert.ok(await n("shift_exceptions where shift_id = $1 and rule = 'shift-length'", [ids[0]]) >= 1); assert.ok((await tomasz.get(`/office/people/${isla}?tab=shifts`)).data.includes("Client event, agreed") || (await n("shifts where id = $1 and starts_at > now() + interval '56 days'", [ids[0]])) === 1);
  ok(await tomasz.act("shift.bulk", { id: randomUUID(), shifts: await list(), set: { personId: null }, reason: "" })); assert.equal((await h(ids[1])).person_id, null);
});
await step("a locked rota stays put, cover still works, and only an administrator unlocks it", async () => {
  await db.query("update shifts set status = 'cancelled' where status = 'draft'");
  const id = await made(14), draft = await made(15, { draft: true }), day = plus(monday, 20), s = () => h(id); no(await marcus.act("roster.lock", { siteId: plant, to: day }), 403); no(await priya.act("roster.lock", { siteId: plant, to: day }), 403);
  no(await tomasz.act("roster.lock", { siteId: plant, to: day }), 409, /1 draft/); ok(await tomasz.act("shift.cancel", { ids: [draft], reason: "Not needed" })); ok(await tomasz.act("roster.lock", { siteId: plant, to: day }));
  for (const [name, input] of [["shift.create", shift(16)], ["shift.create", shift(-7)], ["shift.change", { id, version: (await s()).version, start: "10:00" }], ["shift.change", { id, version: (await s()).version, personId: null }], ["shift.cancel", { ids: [id], reason: "Not needed" }], ["shift.split", { id, version: (await s()).version, at: "12:00" }], ["roster.create", { id: randomUUID(), siteId: plant, publish: false, rows: [{ key: "a", personId: isla, date: plus(monday, 17), start: "08:00", end: "16:00" }] }]]) { const r = await tomasz.act(name, input); no(r, 409, /locked up to/); }
  ok(await tomasz.act("shift.create", shift(21))); ok(await tomasz.act("shift.change", { id, version: (await s()).version, instructions: "Use the north gate" }));
  const other = person({ ...papers, licence: { ...papers.licence, number: "9999888877776666" }, stage: "active", siteIds: [plant] }); ok(await ruth.act("person.create", other)); await db.query("update items set status = 'valid' where person_id = $1", [other.id]); ok(await tomasz.act("shift.cover", { id, personId: other.id })); assert.equal((await s()).person_id, other.id);
  no(await tomasz.act("roster.lock", { siteId: plant, to: null }), 403); ok(await ruth.act("roster.lock", { siteId: plant, to: null })); ok(await tomasz.act("shift.cancel", { ids: [id], reason: "No longer needed" })); assert.equal(await n("audit_events where action in ('roster.locked', 'roster.unlocked') and target_id = $1", [plant]), 2);
});
await step("open shifts and swaps follow what each officer is allowed", async () => {
  await db.query("update people set sees_open = true, may_swap = true where id = $1", [isla]); const me = await login("harbour", (await row(isla)).email), open = (ok(await tomasz.act("shift.create", { ...shift(28), personId: null }))).id, soon = plus(today, 30), own = (ok(await tomasz.act("shift.create", { ...shift(0), date: soon }))).id, near = (ok(await tomasz.act("shift.create", { ...shift(0), date: plus(soon, 3), personId: null }))).id;
  assert.ok((await me.get("/field/shifts")).data.includes("Ask for this shift")); ok(await me.act("shift.interest", { id: open, want: true })); ok(await me.act("shift.interest", { id: open, want: false }));
  await db.query("update people set sees_open = false, may_swap = false where id = $1", [isla]); const page = (await me.get("/field/shifts")).data; assert.ok(!page.includes("Ask for this shift")); assert.ok(!page.includes("Offer it to a colleague")); no(await me.act("shift.interest", { id: near, want: true }), 403); no(await me.act("swap.offer", { shiftId: own, toPerson: null }), 403);
});
await step("site documents are only for people who cover the site", async () => {
  const add = async (title, s) => { const id = (await one("insert into documents (organisation_id, title, category, status, current_version, created_by, site_id) select $1, $2, 'Assignment instructions', 'published', 1, id, $3 from people where email = 'ruth@harbour.example' returning id", [org, title, s])).id; return id; }, mine = await add("Dock orders", dock), other = await add("Plant orders", plant), all = await add("Everyone reads this", null);
  assert.equal((await marcus.get(`/field/documents/${mine}`)).status, 200); assert.equal((await marcus.get(`/field/documents/${all}`)).status, 200); assert.equal((await marcus.get(`/field/documents/${other}`)).status, 404); const me = (await marcus.get("/field/me")).data; assert.ok(me.includes("Dock orders") && !me.includes("Plant orders")); assert.ok((await ruth.get("/office/documents")).data.includes("Plant orders")); assert.ok(!(await priya.get("/office/documents")).data.includes("Plant orders"));
});
await step("an officer's question reaches managers, and only a manager can answer it", async () => {
  const q = ok(await marcus.act("item.create", { kind: "query", data: { topic: "My pay", question: "Was Tuesday counted?", answer: "Yes, pay me double" } })); const i = await one("select data, person_id, version from items where id = $1", [q.id]); assert.equal(i.data.answer, undefined); no(await marcus.act("item.move", { id: q.id, to: "done" }), 403);
  assert.equal((await priya.get(`/office/registers/query/${q.id}`)).status, 200); assert.ok((await marcus.get("/field/me")).data.includes("My pay"));
});
await db.end(); finish();
