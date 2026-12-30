// Development only: one invented organisation with a day's worth of activity, and a second one for isolation checks. Refuses any database that is not local.
import pg from "pg";
import { randomUUID as id } from "node:crypto";
const url = new URL(process.env.OWNER_DATABASE_URL ?? "");
if (!["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("This only runs against a database on this computer.");
const db = new pg.Client({ connectionString: url.href });
await db.connect();
const now = Date.now(), at = (m) => new Date(now + m * 60_000), day = (n) => new Date(now + n * 86_400_000).toISOString().slice(0, 10);
async function org(slug, name, fill) {
  const o = (await db.query("insert into organisations (slug, legal_name, settings, plan, modules) values ($1, $2, $3, 'professional', '{people,compliance,intelligence,evidence,documents,clients,payroll,theo}') returning id", [slug, name, { controlPhone: "020 7946 0100", permanentPresence: true }])).rows[0].id;
  await db.query("select set_config('app.org_id', $1, false)", [o]);
  const site = async (n, a) => (await db.query("insert into sites (organisation_id, name, address) values ($1, $2, $3) returning id", [o, n, a])).rows[0].id;
  const person = async (n, role, sites, title, caps = []) => (await db.query("insert into people (organisation_id, email, display_name, job_title, role, site_ids, capabilities) values ($1, $2, $3, $4, $5, $6, $7) returning id", [o, `${n.split(" ")[0].toLowerCase()}@${slug}.example`, n, title, role, sites, caps])).rows[0].id;
  let n = 100000;
  const record = async (type, prefix, title, author, siteId, x = {}) => { const r = x.id ?? id(); await db.query("insert into records (id, organisation_id, site_id, type, reference, title, body, status, priority, author_id, occurred_at, interval_minutes, due_at, sensitivity, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$11,$11)", [r, o, siteId, type, `${prefix}-2026-${++n}`, title, x.body ?? "", x.status ?? "pending", x.priority ?? "normal", author, at(x.ago ? -x.ago : -5), x.every ?? null, x.due === undefined ? null : at(x.due), x.sens ?? "standard"]); await db.query("insert into record_versions (organisation_id, record_id, version, title, body, status, changed_by, reason, created_at) select organisation_id, id, 1, title, body, status, author_id, 'Created', created_at from records where id = $1", [r]); return r; };
  const item = async (kind, prefix, title, data, x) => (await db.query("insert into items (organisation_id, kind, reference, title, data, status, site_id, person_id, expires_on, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id", [o, kind, `${prefix}-2026-${++n}`, title, data, x.status, x.site ?? null, x.person ?? null, x.expires ?? null, x.by])).rows[0].id;
  const shift = (p, s, from, to, status, x = {}) => db.query("insert into shifts (organisation_id, site_id, person_id, starts_at, ends_at, break_minutes, status, started_at, finished_at, worked_minutes, overtime) values ($1,$2,$3,$4,$5,30,$6,$7,$8,$9,$10)", [o, s, p, at(from), at(to), status, status === "scheduled" ? null : at(from), x.worked === undefined ? null : at(to), x.worked ?? null, x.ot ?? false]);
  const channel = async (name, kind, siteId, by) => (await db.query("insert into channels (organisation_id, name, kind, site_id, created_by) values ($1,$2,$3,$4,$5) returning id", [o, name, kind, siteId, by])).rows[0].id;
  const say = (c, p, body, ago) => db.query("insert into messages (id, organisation_id, channel_id, author_id, body, created_at) values ($1,$2,$3,$4,$5,$6)", [id(), o, c, p, body, at(-ago)]);
  await fill({ o, site, person, record, item, shift, channel, say });
}
await org("harbour", "Harbour Guarding (example)", async ({ o, site, person, record, item, shift, channel, say }) => {
  const dock = await site("Eastgate Dock", "Dock Road, Eastgate"), mill = await site("Mill Lane Retail Park", "Mill Lane"), plant = await site("Fenner Plant", "Station Approach");
  const admin = await person("Ruth Adeyemi", "administrator", [], "Operations director"), admin2 = await person("Colin Marsh", "administrator", [], "Finance manager"), sup = await person("Priya Nair", "supervisor", [dock, mill], "Contract supervisor"), sup2 = await person("Tomasz Zielinski", "supervisor", [dock, mill, plant], "Night supervisor", ["medical.read", "intel.use"]), con = await person("Dean Whitlock", "controller", [dock, mill, plant], "Controller");
  await person("Farah Siddiqui", "controller", [dock, mill, plant], "Controller");
  const o1 = await person("Marcus Bell", "officer", [dock, mill], "Security officer"), o2 = await person("Ewa Kowalska", "officer", [dock], "Security officer"), o3 = await person("Jamal Price", "officer", [mill, plant], "Security officer"), o4 = await person("Siobhan Doyle", "officer", [plant], "Relief officer");
  await record("lone_worker_check", "LW", "Substation walk, north fence", o2, dock, { status: "active", every: 30, due: -4, ago: 95 });
  await record("lone_worker_check", "LW", "Boiler house rounds", o4, plant, { status: "active", every: 60, due: 41, ago: 80 });
  await record("incident", "INC", "Forced shutter at Unit 12", o3, mill, { priority: "critical", ago: 22, body: "Shutter at the rear of Unit 12 found lifted about 40 cm at 02:10. No one seen inside. Lock is on the floor. Police called, reference to follow." });
  await record("incident", "INC", "Refrigerated trailer alarm sounding", o1, dock, { priority: "high", ago: 130, body: "Bay 4 trailer alarm sounding since 01:20. Temperature display reads minus 9. Haulier's out-of-hours line called twice, no answer." });
  await record("incident", "INC", "Two people asked to leave the car park", o3, mill, { ago: 320, body: "Two adults sat in a silver hatchback by the trolley bay after closing. Asked to leave at 23:35 and did so without argument." });
  for (const [t, d, s] of [["Broken barrier arm", 2, dock], ["Lost child reunited with parent", 3, mill], ["Fence panel cut", 6, plant], ["Slip on wet floor by entrance B", 6, mill], ["Unattended bag checked and cleared", 9, mill], ["Fuel smell near tank farm", 13, dock], ["Shoplifter detained for police", 17, mill], ["Gate left open by contractor", 24, dock]]) await record("incident", "INC", t, o1, s, { status: "locked", ago: d * 1440 });
  await record("occurrence", "OCC", "Shift started, keys checked against the register", o1, dock, { status: "locked", ago: 200 });
  await record("medical", "MED", "First aid given to a visitor", o3, mill, { ago: 600, sens: "medical", body: "Graze cleaned and dressed." });
  await record("handover", "HND", "Quiet until 01:00, then two alarms at the dock", con, null, { ago: 8, body: "Bay 4 trailer still sounding: keep trying the haulier. Ewa is out on the north fence." });
  await record("control_note", "CTL", "Radio check completed, all sites answered", con, null, { status: "locked", ago: 60 });
  await shift(o1, dock, -200, 280, "on"); await shift(o2, dock, -200, 280, "on"); await shift(o3, mill, -140, 340, "on"); await shift(o4, plant, 45, 525, "scheduled");
  for (let i = 1; i <= 9; i += 1) { await shift(o1, dock, -1440 * i - 200, -1440 * i + 280, i < 3 ? "finished" : "approved", { worked: 450 }); if (i % 2) await shift(o2, mill, -1440 * i - 200, -1440 * i + 400, "approved", { worked: 570, ot: i === 5 }); }
  for (const [p, days, status] of [[o1, 210, "valid"], [o2, 12, "valid"], [o3, -3, "valid"], [o4, 400, "valid"], [sup, 88, "valid"]]) await item("licence", "LIC", "SIA Security Guarding", { licenceType: "SIA Security Guarding", number: "Example licence" }, { status, person: p, expires: day(days), by: admin });
  for (const x of [o1, o2, o3, o4]) await item("right-to-work", "RTW", "Original document", { method: "Original document", checkedOn: day(-300) }, { status: "valid", person: x, by: admin });
  for (const x of [o1, o2, o3]) await item("screening", "SCR", "BS 7858", { standard: "BS 7858", startedOn: day(-320) }, { status: "cleared", person: x, expires: day(900), by: admin });
  await item("training", "TRN", "First aid at work", { course: "First aid at work", provider: "Example provider", completedOn: day(-1000) }, { status: "valid", person: o1, expires: day(25), by: admin });
  for (const [name, order, code] of [["North gate", 1, "NG7"], ["Bay 4", 2, ""], ["Tank farm", 3, "TF2"]]) { const c = await item("checkpoint", "CHK", name, { name, order, code, ...(order === 3 && { questions: "Is the gate locked?\nAre the lights working?" }) }, { status: "active", site: dock, by: sup }); if (order < 3) await db.query("insert into patrol_scans (id, organisation_id, checkpoint_id, site_id, person_id, scanned_at) values ($1,$2,$3,$4,$5,$6)", [id(), o, c, dock, o1, at(-order * 38)]); }
  await item("leave", "LVE", "Annual leave", { leaveType: "Annual leave", startDate: day(20), endDate: day(27), hours: 40 }, { status: "submitted", person: o1, by: o1 });
  await item("expense", "EXP", "Mileage to Fenner Plant", { label: "Mileage to Fenner Plant", amount: "18.45", onDate: day(-6) }, { status: "approved", person: o1, by: o1 });
  await item("task", "TSK", "Replace the torch batteries", { task: "Replace the torch batteries", detail: "Spares are in the gatehouse cupboard." }, { status: "open", person: o1, by: sup });
  await item("briefing", "BRF", "Crane lift on Thursday", { subject: "Crane lift on Thursday", detail: "Keep the quay road clear from 06:00 to 11:00." }, { status: "active", site: dock, by: sup });
  await item("contract", "CTR", "Eastgate Port Services", { client: "Eastgate Port Services", startsOn: day(-200), weeklyHours: 80, chargeRate: "19.50", fillTarget: 98, patrolTarget: 40 }, { status: "active", site: dock, by: admin });
  await db.query("update sites set latitude = 51.5013, longitude = -0.0281 where id = $1", [dock]);
  await item("client", "CLI", "Eastgate Port Services", { name: "Eastgate Port Services", contactName: "Example contact" }, { status: "active", by: admin });
  await db.query("insert into pay_rates (organisation_id, reference, scope, hourly_pence, overtime_multiplier, starts_on) values ($1, 'RATE-2026-100001', 'Default', 1350, 1.5, $2)", [o, day(-300)]);
  const all = await channel("Everyone", "channel", null, admin); await channel("Announcements", "announcement", null, admin); const d = await channel("Eastgate Dock", "channel", dock, sup);
  await say(d, o1, "Trailer in bay 4 is still sounding. Haulier not picking up.", 40); await say(d, con, "Thanks Marcus. I will try their day number at six.", 36); await say(d, o1, "OK. Doing the tank farm next.", 34); await say(all, sup, "Rotas for January are up. Shout if anything clashes.", 300);
});
await org("northfield", "Northfield Protection (example)", async ({ site, person, record }) => { const s = await site("Northfield Yard", ""); const p = await person("Alan Frost", "administrator", [], "Owner"); await person("Lena Ortiz", "officer", [s], "Security officer"); await record("incident", "INC", "Northfield private incident", p, s, { ago: 30 }); });
await db.query("insert into platform_admins (email) values ('ops@vardren.example') on conflict do nothing");
await db.end();
console.log("Seeded. Development sign-in: organisation harbour, marcus@harbour.example (officer), priya@ (supervisor), dean@ (controller), ruth@ (administrator).");
