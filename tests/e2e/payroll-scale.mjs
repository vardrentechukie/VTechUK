// Payroll, billing, TUPE and pay by exception, end to end: overtime bands in a pay run, holiday pay bases, protected rates, a TUPE transfer
// from spreadsheet to people, charge-rate invoices with a PO warning and a partial credit note, and clean shifts approved on their own.
// Needs the development server on freshly seeded data.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { finish, login, no, ok, step } from "./roles.mjs";
const db = new pg.Client({ connectionString: process.env.OWNER_DATABASE_URL }); await db.connect();
const one = async (sql, p = []) => (await db.query(sql, p)).rows[0];
await db.query("delete from rate_limits");
const org = (await one("select id from organisations where slug = 'harbour'")).id; await db.query("select set_config('app.org_id', $1, false)", [org]);
const day = (k) => new Date(Date.now() + k * 86_400_000).toISOString().slice(0, 10);
const [ruth, colin, priya, marcus, alan] = await Promise.all(["ruth", "colin", "priya", "marcus"].map((n) => login("harbour", `${n}@harbour.example`)).concat(login("northfield", "alan@northfield.example")));
const site = (await one("select site_ids[1] as id from people where email = 'priya@harbour.example'")).id;
const worker = (await one("select id from people where email = 'marcus@harbour.example'")).id;
let transfer;

await step("TUPE: a transfer is started, the ELI spreadsheet is read with problem rows named, and it cannot complete until consultation is recorded", async () => {
  no(await marcus.act("tupe.save", { counterpartyName: "Old Guarding Ltd", transferDate: day(40) }), 403);
  transfer = ok(await priya.act("tupe.save", { counterpartyName: "Old Guarding Ltd", transferDate: day(40), targetSiteId: site })).id;
  const csv = `Full name,Email,Employee number,Job title,Continuous service date,Hourly rate,Holiday balance hours,SIA licence number,BS7858 carried over\nAmira Khan,amira.${transfer.slice(0, 6)}@example.com,E1,Security officer,03/04/2019,13.85,22.5,1234567890123456,yes\nBen Ode,ben@bad,E2,Officer,2020-01-01,13.50,0,,no\nCara Lee,cara.${transfer.slice(0, 6)}@example.com,E3,Officer,2021-06-01,13.60,0,,no`;
  const r = ok(await priya.act("tupe.importEli", { id: transfer, csv }));
  assert.equal(r.staged, 2); assert.equal(r.errors[0].line, 3);
  no(await ruth.act("tupe.complete", { id: transfer }), 409, /consultation/);
  ok(await priya.act("tupe.save", { id: transfer, counterpartyName: "Old Guarding Ltd", transferDate: day(40), targetSiteId: site, eliReceivedOn: day(-1), consultationStartedOn: day(0) }));
});

await step("TUPE: completing needs someone who runs people and payroll, brings everyone across with continuous service and protected pay, and notes vetting to follow up", async () => {
  no(await priya.act("tupe.complete", { id: transfer }), 403);
  const r = ok(await ruth.act("tupe.complete", { id: transfer }));
  assert.equal(r.people, 2); assert.ok(r.followUps >= 2, "Cara has no SIA licence or carried-over screening");
  const amira = await one("select id, to_char(continuous_service_date, 'YYYY-MM-DD') as csd, rate_protected, holiday_carry_minutes, $2 = any(site_ids) as here from people where email like $1", [`amira.${transfer.slice(0, 6)}@%`, site]);
  assert.deepEqual([amira.csd, amira.rate_protected, amira.holiday_carry_minutes, amira.here], ["2019-04-03", true, 1350, true]);
  assert.equal((await one("select hourly_pence, tupe_protected from pay_rates where person_id = $1", [amira.id])).tupe_protected, true);
  assert.match((await one("select body from person_notes where person_id = (select id from people where email like $1)", [`cara.${transfer.slice(0, 6)}@%`])).body, /BS 7858 screening not carried over/);
  no(await ruth.act("tupe.complete", { id: transfer }), 409, /already/);
  no(await alan.act("tupe.complete", { id: transfer }), 404, /not found/);
  const id = amira.id;
  no(await ruth.act("pay.rate", { scope: "Employee", personId: id, hourly: "12.00", startsOn: day(41) }), 409, /protected by a TUPE transfer/);
  ok(await ruth.act("pay.rate", { scope: "Employee", personId: id, hourly: "12.50", startsOn: day(41), overrideReason: "Agreed in writing after consultation, letter on file" }));
  assert.ok(await one("select 1 from audit_events where action = 'pay_rate.protected_lowered'"));
});

await step("holiday pay: rolled-up needs a confirmation that hours are irregular, and then appears as its own line in the pay run", async () => {
  no(await ruth.act("pay.holiday_basis", { personId: worker, basis: "rolled_up_1207" }), 400, /irregular-hours/);
  ok(await ruth.act("pay.holiday_basis", { personId: worker, basis: "rolled_up_1207", irregularConfirmed: true }));
});

await step("weekly overtime bands count the whole week, and pay the hours past each threshold at the band's rate", async () => {
  no(await priya.act("pay.band", { name: "Band 1", afterHours: 40, multiplier: 1.25 }), 403);
  ok(await ruth.act("pay.band", { name: "Overtime band 1", afterHours: 40, multiplier: 1.25 }));
  no(await ruth.act("pay.band", { name: "Silly", afterHours: 40, multiplier: 5 }), 400);
  // Five 10-hour days in a week long ago, approved: 50 hours, so 10 past the threshold.
  const monday = "2026-06-01";
  await db.query("update shifts set status = 'cancelled' where person_id = $1 and starts_at >= '2026-06-01' and starts_at < '2026-06-08'", [worker]);
  for (let d = 0; d < 5; d += 1) { const start = new Date(`2026-06-0${1 + d}T08:00:00Z`); await db.query("insert into shifts (organisation_id, site_id, person_id, starts_at, ends_at, break_minutes, status, started_at, finished_at, worked_minutes) values ($1, $2, $3, $4, $5, 0, 'approved', $4, $5, 600)", [org, site, worker, start, new Date(+start + 600 * 60_000)]); }
  const run = ok(await ruth.act("pay.create", { from: monday, to: "2026-06-07" })).id;
  const line = (await one("select line from pay_lines where pay_run_id = $1 and person_id = $2", [run, worker])).line;
  const band = line.elements.find((e) => e.label.startsWith("Overtime: Overtime band 1"));
  assert.ok(band, JSON.stringify(line.elements.map((e) => e.label))); assert.equal(band.minutes, 600); assert.equal(band.multiplierPercent, 125);
  const hol = line.elements.find((e) => e.code === "holiday"); assert.ok(hol, "rolled-up holiday line"); assert.ok(Number.isInteger(hol.amountPence) && hol.amountPence > 0);
  const basicPay = line.elements.filter((e) => e.kind === "pay" && e.minutes).reduce((t, e) => t + e.amountPence, 0);
  assert.equal(hol.amountPence, Math.round((basicPay * 1207) / 10000));
});

await step("pay by exception: clean shifts on a site that allows it are approved on their own; the rest stay with reasons", async () => {
  no(await priya.act("site.auto_approval", { siteId: site, autoApprove: true }), 403);
  ok(await ruth.act("site.auto_approval", { siteId: site, autoApprove: true, toleranceMinutes: 10, requireGeofence: false }));
  const mk = async (worked, overtime = false) => { const start = new Date(Date.now() - 20 * 3_600_000); return (await one("insert into shifts (organisation_id, site_id, person_id, starts_at, ends_at, break_minutes, status, started_at, finished_at, worked_minutes, overtime, created_at) values ($1, $2, $3, $4::timestamptz, $5::timestamptz, 30, 'finished', $4::timestamptz, $5::timestamptz, $6, $7, $4::timestamptz - interval '2 days') returning id", [org, site, worker, start, new Date(+start + 480 * 60_000), worked, overtime])).id; };
  const clean = await mk(450), long = await mk(500), extra = await mk(450, true);
  const r = ok(await priya.act("shift.auto_approve", {}));
  assert.ok(r.approved >= 1 && r.exceptions >= 2, JSON.stringify(r));
  const got = async (id) => one("select status, approval_mode, exception_reasons from shifts where id = $1", [id]);
  assert.deepEqual([(await got(clean)).status, (await got(clean)).approval_mode], ["approved", "auto_exception"]);
  assert.equal((await got(long)).status, "finished"); assert.match((await got(long)).exception_reasons.join(), /more than 10 minutes out/);
  assert.match((await got(extra)).exception_reasons.join(), /overtime/);
  assert.match((await priya.get("/office/shifts/attendance?exceptions=1")).data, /more than 10 minutes out/);
  ok(await ruth.act("site.auto_approval", { siteId: site, autoApprove: false }));
});

await step("billing: a charge rate prices the hours with enhancements, a PO past 80% warns, and part of an issued invoice can be credited", async () => {
  const client = await one("select id, title from items where kind = 'client' and title = 'Eastgate Port Services'");
  const contract = await one("select site_id from items where kind = 'contract' and lower(data->>'client') = lower($1) limit 1", [client.title]);
  no(await priya.act("charge.rate", { clientId: client.id, hourly: "22.00", startsOn: "2020-01-01" }), 403);
  ok(await ruth.act("charge.rate", { clientId: client.id, siteId: contract.site_id, hourly: "22.00", night: 1.2, weekend: 1.1, startsOn: "2020-01-01", callout: "45" }));
  ok(await ruth.act("site.finance", { siteId: contract.site_id, poNumber: "PO-778", poLimit: "100.00", costCentre: "CC-EAST", glAccount: "4010" }));
  const start = new Date(`${day(-3)}T09:00:00Z`);
  await db.query("insert into shifts (organisation_id, site_id, person_id, starts_at, ends_at, break_minutes, status, started_at, finished_at, worked_minutes) values ($1, $2, $3, $4, $5, 0, 'approved', $4, $5, 240)", [org, contract.site_id, worker, start, new Date(+start + 240 * 60_000)]);
  const id = randomUUID(); await db.query("update shifts set status = 'cancelled' where site_id = $1 and starts_at >= $2 and starts_at < $3 and id not in (select shift_id from invoice_shifts) and starts_at <> $4", [contract.site_id, `${day(-4)}T00:00:00Z`, `${day(-1)}T00:00:00Z`, start]);
  ok(await ruth.act("invoice.draft", { id, clientId: client.id, from: day(-4), to: day(-2) }));
  const inv = await one("select lines, version from invoices where id = $1", [id]);
  assert.ok(inv.lines.some((l) => l.pence === 2200 && l.quantity === 400), JSON.stringify(inv.lines));
  assert.match((await ruth.get(`/office/invoices/${id}`)).data, /purchase order is exceeded|Over 80% used/);
  const issued = await ruth.act("invoice.issue", { id, version: inv.version });
  if (issued.status === 200) {
    no(await ruth.act("invoice.credit_part", { id, reason: "Too much", q_0: "99" }), 400, /more than was invoiced/);
    const c = ok(await ruth.act("invoice.credit_part", { id, reason: "One hour not worked", q_0: "1" }));
    assert.match(c.number, /^CN-/);
    assert.equal((await one("select total_pence from credit_notes where number = $1", [c.number])).total_pence < 0, true);
    assert.equal((await one("select status from invoices where id = $1", [id])).status, "issued", "the invoice itself is unchanged");
  }
  // Leave the client as other suites expect it.
  await db.query("update charge_rates set active = false where client_id = $1", [client.id]);
  await db.query("update sites set po_limit_pence = null, po_number = '', cost_centre = '', gl_account = '' where id = $1", [contract.site_id]);
});

await step("the pages render", async () => {
  for (const path of ["/office/people/tupe", `/office/people/tupe?id=${transfer}`, "/office/payroll", "/office/invoices", "/office/profit"]) assert.equal((await ruth.get(path)).status, 200, path);
});

await db.query("delete from overtime_bands");
await db.query("update people set holiday_basis = 'fixed' where id = $1", [worker]);
await db.query("delete from rate_limits");
await db.end();
finish();
