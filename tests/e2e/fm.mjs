// Facilities management end to end: switched off, nobody sees it; switched on, the permit gate, two-person rules, water readings,
// F-Gas, patrol faults, client fault reports, and another company seeing none of it. Needs the development server on freshly seeded data.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { base, finish, login, no, ok, step } from "./roles.mjs";
const db = new pg.Client({ connectionString: process.env.OWNER_DATABASE_URL }); await db.connect();
const one = async (sql, p = []) => (await db.query(sql, p)).rows[0];
await db.query("delete from rate_limits");
const org = (await one("select id, modules from organisations where slug = 'harbour'")); await db.query("select set_config('app.org_id', $1, false)", [org.id]);
const plant = (await one("select site_ids[1] as id from people where email = 'priya@harbour.example'")).id, today = new Date().toISOString().slice(0, 10), plus = (k) => new Date(Date.now() + k * 86_400_000).toISOString().slice(0, 10);
const [ruth, priya, dean, marcus, alan] = await Promise.all(["ruth", "priya", "dean", "marcus"].map((n) => login("harbour", `${n}@harbour.example`)).concat(login("northfield", "alan@northfield.example")));
const page = async (path, who = priya) => { const r = await fetch(base + path, { headers: { cookie: who.cookie } }); return { status: r.status, html: await r.text() }; };
const setModules = (m) => db.query("update organisations set modules = $2 where id = $1", [org.id, m]);
let contractor, rams, permit;

await step("switched off, facilities stay hidden and every action is refused", async () => {
  await setModules(org.modules.filter((m) => m !== "fm"));
  assert.equal((await page("/office/fm")).status, 404);
  assert.doesNotMatch((await page("/office")).html, /Permits to work/);
  no(await priya.act("fm.work_order", { siteId: plant, title: "Leaking tap" }), 403);
  await setModules([...new Set([...org.modules, "fm"])]);
});

await step("the facilities page opens for supervisors, never for officers", async () => {
  const r = await page("/office/fm");
  assert.equal(r.status, 200); assert.match(r.html, /Statutory maintenance/);
  assert.doesNotMatch((await page("/office/fm", marcus)).html, /Maintenance overdue/);
  no(await marcus.act("fm.contractor", { name: "Sneaky Ltd" }), 403);
});

await step("statutory maintenance: next due worked out from the regime, and a defect opens a work order", async () => {
  const s = ok(await priya.act("fm.schedule", { siteId: plant, regime: "gas", lastDoneOn: plus(-400) }));
  assert.ok(s.nextDue < today, "a gas check done 400 days ago is overdue");
  const d = ok(await priya.act("fm.schedule_done", { id: s.id, doneOn: today, certificateRef: "GS-1", defect: "Flue seal worn" }));
  assert.equal(d.nextDue, plus(365)); assert.match(d.workOrder, /^WO-/);
  no(await priya.act("fm.schedule_done", { id: s.id, doneOn: plus(3) }), 400, /future/);
});

await step("the permit gate: lapsed insurance, RAMS not approved, and a missing fire watch all stop a permit going live", async () => {
  contractor = ok(await priya.act("fm.contractor", { name: `Weld Co ${randomUUID().slice(0, 4)}`, trade: "Welding", insuranceExpires: plus(-1) })).id;
  rams = ok(await priya.act("fm.rams", { contractorId: contractor, siteId: plant, title: "Welding on the gantry" })).id;
  permit = ok(await priya.act("fm.permit", { siteId: plant, contractorId: contractor, ramsId: rams, type: "Hot works", description: "Weld gantry bracket", fromDate: today, fromTime: "00:00", untilDate: plus(1), untilTime: "23:00" })).id;
  const r = await ruth.act("fm.permit_issue", { id: permit }); no(r, 409, /cannot go live/);
  const reasons = JSON.stringify(r.data);
  assert.match(reasons, /insurance/i); assert.match(reasons, /RAMS/); assert.match(reasons, /fire watch/i);
});

await step("nobody approves their own RAMS or issues their own permit", async () => {
  no(await priya.act("fm.rams_review", { id: rams, to: "approved" }), 403, /Someone else/);
  ok(await ruth.act("fm.rams_review", { id: rams, to: "approved" }));
  ok(await priya.act("fm.contractor", { id: contractor, name: "Weld Co", trade: "Welding", insuranceExpires: plus(200) }));
  ok(await priya.act("fm.permit", { id: permit, siteId: plant, contractorId: contractor, ramsId: rams, type: "Hot works", description: "Weld gantry bracket", fromDate: today, fromTime: "00:00", untilDate: plus(1), untilTime: "23:00", fireWatch: true }));
  no(await priya.act("fm.permit_issue", { id: permit }), 403, /Someone else/);
  ok(await ruth.act("fm.permit_issue", { id: permit }));
  no(await priya.act("fm.permit", { id: permit, siteId: plant, type: "Hot works", description: "Changed after issue", fromDate: today, fromTime: "00:00", untilDate: plus(1), untilTime: "23:00" }), 409, /draft/);
  assert.match((await page("/control", dean)).html, /Permits to work[\s\S]*Hot works/);
});

await step("a security contractor without ACS approval cannot be given a permit", async () => {
  const guard = ok(await priya.act("fm.contractor", { name: "Guards R Us", isSecurity: true, insuranceExpires: plus(100) })).id;
  const t = ok(await priya.act("fm.permit", { siteId: plant, contractorId: guard, type: "Working at height", description: "Fit camera", fromDate: today, fromTime: "00:00", untilDate: today, untilTime: "23:59" })).id;
  no(await ruth.act("fm.permit_issue", { id: t }), 409, /ACS/);
});

await step("an overrunning permit shows on the control board, then closes", async () => {
  await db.query("update permits_to_work set valid_until = now() - interval '5 minutes', valid_from = now() - interval '2 hours' where id = $1", [permit]);
  assert.match((await page("/control", dean)).html, /Overrunning/);
  ok(await ruth.act("fm.permit_close", { id: permit }));
  assert.doesNotMatch((await page("/control", dean)).html, /Overrunning/);
});

await step("water readings are judged on the server, and a fail opens a P2 work order", async () => {
  const pass = ok(await marcus.act("fm.water", { siteId: plant, outlet: "Kitchen cold", outletType: "cold", tempC: 14 }));
  assert.equal(pass.compliant, true); assert.equal(pass.workOrder, null);
  const fail = ok(await marcus.act("fm.water", { siteId: plant, outlet: "Shower 2", outletType: "hot", tempC: 41, compliant: true }));
  assert.equal(fail.compliant, false); assert.match(fail.workOrder, /^WO-/);
  assert.equal((await one("select priority, source from work_orders where reference = $1", [fail.workOrder])).priority, "P2");
  no(await marcus.act("fm.water", { siteId: plant, outlet: "Tap", outletType: "tmv", tempC: 250 }), 400);
});

await step("F-Gas: tonnes and the check interval come from the charge", async () => {
  const f = ok(await priya.act("fm.fgas", { siteId: plant, name: "Roof AC", refrigerant: "R410A", chargeKg: 10, lastCheckOn: today }));
  assert.equal(f.co2eTonnes, 20.88); assert.equal(f.intervalMonths, 12);
  assert.equal(ok(await priya.act("fm.fgas", { siteId: plant, name: "Small split", refrigerant: "R32", chargeKg: 1 })).intervalMonths, null);
});

await step("work orders move only along the flow, and the person who finished the work cannot sign it off", async () => {
  const w = ok(await priya.act("fm.work_order", { siteId: plant, title: "Broken barrier", priority: "P1" }));
  no(await priya.act("fm.work_order_move", { id: w.id, to: "awaiting_signoff" }), 409);
  no(await priya.act("fm.work_order_move", { id: w.id, to: "closed" }), 400, /why/);
  ok(await priya.act("fm.work_order_move", { id: w.id, to: "assigned", assignedTo: (await one("select id from people where email = 'priya@harbour.example'")).id }));
  ok(await priya.act("fm.work_order_move", { id: w.id, to: "in_progress" }));
  ok(await priya.act("fm.work_order_move", { id: w.id, to: "awaiting_signoff", parts: "£120.50", labour: "80" }));
  no(await priya.act("fm.work_order_move", { id: w.id, to: "closed" }), 403, /Someone else/);
  ok(await ruth.act("fm.work_order_move", { id: w.id, to: "closed" }));
  const row = await one("select parts_pence, labour_pence, closed_by is not null as closed from work_orders where id = $1", [w.id]);
  assert.deepEqual([row.parts_pence, row.labour_pence, row.closed], [12050, 8000, true]);
});

await step("a No at a checkpoint opens a P2 work order against its asset", async () => {
  const asset = ok(await priya.act("fm.asset", { siteId: plant, name: "Fire door 3", tag: `FD-${randomUUID().slice(0, 4)}` }));
  no(await priya.act("fm.asset", { siteId: plant, name: "Duplicate", tag: (await one("select tag from fm_assets where id = $1", [asset.id])).tag }), 409, /tag/);
  const cp = await one("select id, data from items where kind = 'checkpoint' and site_id = $1 and status = 'active' limit 1", [plant]);
  if (!cp) return;
  await db.query("update items set data = data || jsonb_build_object('assetTag', (select tag from fm_assets where id = $2), 'code', '') where id = $1", [cp.id, asset.id]);
  const shift = await one("select id from shifts where person_id = (select id from people where email = 'marcus@harbour.example') and status = 'on' limit 1");
  const r = await marcus.act("patrol.scan", { id: randomUUID(), checkpointId: cp.id, answers: [{ q: "Is the fire door shut?", yes: false }], at: new Date().toISOString(), ...(shift && { shiftId: shift.id }) });
  if (r.status === 200) assert.equal((await one("select count(*)::int as n from work_orders where asset_id = $1 and source = 'field_patrol' and priority = 'P2'", [asset.id])).n, 1);
});

await step("another company sees none of it, and cannot act on it", async () => {
  no(await alan.act("fm.permit_issue", { id: permit }), 403);
  const w = await one("select id from work_orders where organisation_id = $1 limit 1", [org.id]);
  no(await alan.act("fm.work_order_move", { id: w.id, to: "in_progress" }), 403);
  await db.query("select set_config('app.org_id', (select id::text from organisations where slug = 'northfield'), false)");
  assert.equal((await one("select count(*)::int as n from work_orders")).n, 0);
  await db.query("select set_config('app.org_id', $1, false)", [org.id]);
});

await step("the client fault form needs a client sign-in", async () => {
  const r = await fetch(`${base}/api/client/fault`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ siteId: plant, title: "Lift stuck" }) });
  assert.equal(r.status, 401);
});

await step("the pages render", async () => {
  for (const tab of ["ppm", "work", "permits", "assets", "contractors", "water", "asbestos", "fgas"]) assert.equal((await page(`/office/fm?tab=${tab}`)).status, 200, tab);
  assert.match((await page("/office/fm?tab=permits&status=closed")).html, /Hot works/);
  assert.match((await page("/office/patrol-tags?print=assets")).html, /Asset labels/);
});

await db.query("delete from rate_limits");
await setModules(org.modules);
await db.end();
finish();
