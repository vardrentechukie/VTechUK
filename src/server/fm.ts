import "server-only";
import type { PoolClient } from "pg";
import { z } from "zod";
import { calculateFGas, evaluatePermitGate, evaluateWaterTemp, gwp, nextDue, permitTypes, priorities, regimeOf, regimes, slaDue, workOrderFlow, type Priority, type Refrigerant, type WorkOrderStatus } from "@/domain/fm-laws";
import { addDays, fromLondon, localParts } from "@/domain/time";
import { action, inTenant, newReference } from "./action";
import { HttpError, notFoundError, refuse } from "./errors";
import { notify, peopleCovering } from "./notify";
import { need, type Principal } from "./principal";

/**
 * Facilities management: assets, statutory maintenance, work orders, contractors, RAMS, permits to work, asbestos, water hygiene and F-Gas.
 * Every rule that matters is applied here on the server: a permit cannot go live past the gate, a failed water reading always raises a work
 * order, F-Gas intervals are worked out from the charge, and nobody signs off their own work.
 */
const today = () => localParts(new Date()).date;
const manager = (p: Principal) => need(p, "fm.manage", "fm");
const siteOk = (p: Principal, siteId: string) => { if (p.role !== "administrator" && !p.siteIds.includes(siteId)) throw notFoundError("That site"); };
const opt = z.preprocess((v) => (v === "" ? null : v), z.uuid().nullish());
const date = z.preprocess((v) => (v === undefined || v === "" ? null : v), z.iso.date().nullable());
const text = (max: number) => z.string().trim().max(max).default("");
/** Pounds as typed ("£1,250.50"), kept as whole pence. Blank leaves the amount as it was. */
const money = z.string().trim().default("").transform((v, c) => { if (!v) return null; const n = Number(v.replace(/[£,\s]/g, "")); if (!Number.isFinite(n) || n < 0 || n > 1_000_000) { c.addIssue({ code: "custom", message: "Enter an amount in pounds" }); return z.NEVER; } return Math.round(n * 100); });
const list = z.preprocess((v) => (typeof v === "string" ? v.split(/[\n,]/) : v), z.array(z.string().trim().max(80)).max(20)).transform((a) => a.filter(Boolean)).default([]);

/** Raises a work order. Used by the office, the client portal, failed patrol checks, failed water readings and maintenance defects. */
export async function raiseWorkOrder(db: PoolClient, org: string, w: { siteId: string; assetId?: string | null; title: string; detail?: string; priority: Priority; source: "field_patrol" | "legionella_alert" | "ppm_defect" | "office" | "client_portal"; raisedBy?: string | null; raisedByClient?: string | null }): Promise<{ id: string; reference: string }> {
  const reference = await newReference(db, "work_orders", "WO"), due = slaDue(new Date(), w.priority);
  const id = (await db.query("insert into work_orders (organisation_id, reference, site_id, asset_id, title, detail, priority, source, sla_due_at, raised_by, raised_by_client) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning id", [org, reference, w.siteId, w.assetId ?? null, w.title.slice(0, 160), (w.detail ?? "").slice(0, 4000), w.priority, w.source, due, w.raisedBy ?? null, w.raisedByClient ?? null])).rows[0].id as string;
  if (["P1", "P2"].includes(w.priority)) await notify(db, org, (await peopleCovering(db, w.siteId, ["supervisor", "administrator"])).filter((x) => x !== w.raisedBy), { title: `${priorities[w.priority].label}: ${w.title}`.slice(0, 120), body: `${reference}. Due by ${due.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" })}.`, href: `/office/fm?tab=work#${id}` });
  return { id, reference };
}

// ------------------------------------------------------------------------------------------------------------------------ Contractors
const contractorSave = action(z.object({ id: z.uuid().optional(), name: z.string().trim().min(2, "Enter the contractor's name").max(160), trade: text(80), isSecurity: z.boolean().default(false), acsApproved: z.boolean().default(false), insuranceExpires: date, accreditations: list, schemes: list, email: text(200), phone: text(40), active: z.boolean().default(true) }), async ({ p, db, audit }, i) => {
  manager(p);
  const args = [i.name, i.trade, i.isSecurity, i.acsApproved, i.insuranceExpires, i.accreditations, i.schemes, i.email, i.phone, i.active];
  const r = i.id ? await db.query("update fm_contractors set name = $2, trade = $3, is_security = $4, acs_approved = $5, insurance_expires = $6, accreditations = $7, schemes = $8, email = $9, phone = $10, active = $11 where id = $1 returning id", [i.id, ...args])
    : await db.query("insert into fm_contractors (name, trade, is_security, acs_approved, insurance_expires, accreditations, schemes, email, phone, active) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id", args);
  if (!r.rowCount) throw notFoundError("That contractor");
  await audit(i.id ? "fm.contractor_changed" : "fm.contractor_added", { type: "fm_contractor", id: r.rows[0].id });
  return { id: r.rows[0].id };
});

// ---------------------------------------------------------------------------------------------------------------------------- Assets
const assetSave = action(z.object({ id: z.uuid().optional(), siteId: z.uuid("Choose a site"), building: text(80), zone: text(80), name: z.string().trim().min(2, "Name the asset").max(160), tag: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,40}$/, "Use letters, numbers and dashes for the tag"), category: text(80), criticality: z.enum(["critical", "high", "standard"]).default("standard"), manufacturer: text(80), model: text(80), condition: z.enum(["good", "fair", "poor", "failed"]).default("good"), installedOn: date, active: z.boolean().default(true) }), async ({ p, db, audit }, i) => {
  manager(p); siteOk(p, i.siteId);
  const args = [i.siteId, i.building, i.zone, i.name, i.tag, i.category, i.criticality, i.manufacturer, i.model, i.condition, i.installedOn, i.active];
  try {
    const r = i.id ? await db.query("update fm_assets set site_id = $2, building = $3, zone = $4, name = $5, tag = $6, category = $7, criticality = $8, manufacturer = $9, model = $10, condition = $11, installed_on = $12, active = $13 where id = $1 returning id", [i.id, ...args])
      : await db.query("insert into fm_assets (site_id, building, zone, name, tag, category, criticality, manufacturer, model, condition, installed_on, active, created_by) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) returning id", [...args, p.id]);
    if (!r.rowCount) throw notFoundError("That asset");
    await audit(i.id ? "fm.asset_changed" : "fm.asset_added", { type: "fm_asset", id: r.rows[0].id }, { tag: i.tag });
    return { id: r.rows[0].id };
  } catch (e) { if ((e as { code?: string }).code === "23505") throw new HttpError(409, "Another asset already has that tag", { issues: [{ path: "tag", message: "Another asset already has that tag" }] }); throw e; }
});

// ---------------------------------------------------------------------------------------------------------- Statutory maintenance
const regimeIds = regimes.map((r) => r.id) as [string, ...string[]];
const scheduleSave = action(z.object({ id: z.uuid().optional(), siteId: z.uuid("Choose a site"), assetId: opt, regime: z.enum(regimeIds, "Choose what it is"), title: text(160), intervalDays: z.coerce.number().int().min(1).max(3660).nullish(), lastDoneOn: date, provider: text(160), certificateRef: text(80) }), async ({ p, db, audit }, i) => {
  manager(p); siteOk(p, i.siteId);
  const r0 = regimeOf(i.regime)!, every = i.intervalDays ? { days: i.intervalDays } : r0.every, due = i.lastDoneOn ? nextDue(i.lastDoneOn, every) : null, title = i.title || r0.label;
  if (i.assetId && !(await db.query("select 1 from fm_assets where id = $1 and site_id = $2", [i.assetId, i.siteId])).rowCount) throw notFoundError("That asset");
  const args = [i.siteId, i.assetId ?? null, i.regime, title, i.intervalDays ?? null, i.lastDoneOn, due, i.provider, i.certificateRef];
  const r = i.id ? await db.query("update statutory_schedules set site_id = $2, asset_id = $3, regime = $4, title = $5, interval_days = $6, last_done_on = $7, next_due_on = $8, provider = $9, certificate_ref = $10 where id = $1 returning id", [i.id, ...args])
    : await db.query("insert into statutory_schedules (site_id, asset_id, regime, title, interval_days, last_done_on, next_due_on, provider, certificate_ref) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id", args);
  if (!r.rowCount) throw notFoundError("That schedule");
  await audit(i.id ? "fm.schedule_changed" : "fm.schedule_added", { type: "statutory_schedule", id: r.rows[0].id }, { regime: i.regime });
  return { id: r.rows[0].id, nextDue: due };
});
/** Recording a visit sets the next due date. A defect found raises a work order at once. */
const scheduleDone = action(z.object({ id: z.uuid(), doneOn: z.iso.date("Enter the date it was done"), provider: text(160), certificateRef: text(80), defect: text(1000) }), async ({ p, db, audit }, i) => {
  manager(p);
  const s = (await db.query("select * from statutory_schedules where id = $1 for update", [i.id])).rows[0];
  if (!s) throw notFoundError("That schedule");
  siteOk(p, s.site_id);
  if (i.doneOn > today()) throw new HttpError(400, "It cannot have been done in the future", { issues: [{ path: "doneOn", message: "It cannot have been done in the future" }] });
  const due = nextDue(i.doneOn, s.interval_days ? { days: s.interval_days } : regimeOf(s.regime)?.every ?? { months: 12 });
  await db.query("update statutory_schedules set last_done_on = $2, next_due_on = $3, provider = coalesce(nullif($4, ''), provider), certificate_ref = coalesce(nullif($5, ''), certificate_ref) where id = $1", [i.id, i.doneOn, due, i.provider, i.certificateRef]);
  const wo = i.defect ? await raiseWorkOrder(db, p.organisationId, { siteId: s.site_id, assetId: s.asset_id, title: `Defect: ${s.title}`, detail: i.defect, priority: "P3", source: "ppm_defect", raisedBy: p.id }) : null;
  await audit("fm.schedule_done", { type: "statutory_schedule", id: i.id }, { doneOn: i.doneOn, workOrder: wo?.reference });
  return { nextDue: due, workOrder: wo?.reference ?? null };
});

// ------------------------------------------------------------------------------------------------------------------------ Work orders
const woRaise = action(z.object({ siteId: z.uuid("Choose a site"), assetId: opt, title: z.string().trim().min(2, "Say what is wrong").max(160), detail: text(4000), priority: z.enum(["P1", "P2", "P3", "P4"]).default("P3") }), async ({ p, db, audit }, i) => {
  need(p, "record.create", "fm"); siteOk(p, i.siteId);
  const w = await raiseWorkOrder(db, p.organisationId, { ...i, source: "office", raisedBy: p.id });
  await audit("fm.work_order_raised", { type: "work_order", id: w.id }, { priority: i.priority });
  return w;
});
const woMove = action(z.object({ id: z.uuid(), to: z.enum(["open", "assigned", "in_progress", "awaiting_signoff", "closed"]), assignedTo: opt, contractorId: opt, parts: money, labour: money, note: text(2000) }), async ({ p, db, audit }, i) => {
  manager(p);
  const w = (await db.query("select * from work_orders where id = $1 for update", [i.id])).rows[0];
  if (!w) throw notFoundError("That work order");
  siteOk(p, w.site_id);
  if (!(workOrderFlow[w.status as WorkOrderStatus] as readonly string[]).includes(i.to)) throw new HttpError(409, "That work order cannot move there from where it is");
  if (i.to === "assigned" && !i.assignedTo && !i.contractorId && !w.assigned_to && !w.contractor_id) throw new HttpError(400, "Choose who is doing it");
  if (i.to === "closed" && w.status === "open" && i.note.length < 5) throw new HttpError(400, "Say why it is being closed without the work being done", { issues: [{ path: "note", message: "Say why" }] });
  // Nobody signs off their own work.
  if (i.to === "closed" && w.status === "awaiting_signoff" && w.completed_by === p.id) throw refuse("Someone else has to sign off work you finished");
  if (i.assignedTo && !(await db.query("select 1 from people where id = $1 and active", [i.assignedTo])).rowCount) throw notFoundError("That person");
  if (i.contractorId && !(await db.query("select 1 from fm_contractors where id = $1 and active", [i.contractorId])).rowCount) throw notFoundError("That contractor");
  await db.query(`update work_orders set status = $2, assigned_to = coalesce($3, assigned_to), contractor_id = coalesce($4, contractor_id), parts_pence = coalesce($5, parts_pence), labour_pence = coalesce($6, labour_pence),
    completed_by = case when $2 = 'awaiting_signoff' then $7::uuid else completed_by end, completed_at = case when $2 = 'awaiting_signoff' then now() else completed_at end,
    closed_by = case when $2 = 'closed' then $7::uuid end, closed_at = case when $2 = 'closed' then now() end, closing_note = case when $2 = 'closed' then $8 else closing_note end, updated_at = now() where id = $1`,
    [i.id, i.to, i.assignedTo ?? null, i.contractorId ?? null, i.parts, i.labour, p.id, i.note]);
  if (i.to === "assigned" && i.assignedTo && i.assignedTo !== p.id) await notify(db, p.organisationId, [i.assignedTo], { title: `Work order for you: ${w.title}`.slice(0, 120), body: `${w.reference}, ${w.priority}`, href: `/office/fm?tab=work#${w.id}` });
  await audit("fm.work_order_moved", { type: "work_order", id: i.id }, { from: w.status, to: i.to });
});

// ----------------------------------------------------------------------------------------------------------------- RAMS and permits
const ramsSave = action(z.object({ contractorId: z.uuid("Choose the contractor"), siteId: z.uuid("Choose a site"), title: z.string().trim().min(2, "Say what the job is").max(160), validUntil: date }), async ({ p, db, audit }, i) => {
  manager(p); siteOk(p, i.siteId);
  const id = (await db.query("insert into rams (contractor_id, site_id, title, valid_until, submitted_by) values ($1, $2, $3, $4, $5) returning id", [i.contractorId, i.siteId, i.title, i.validUntil, p.id])).rows[0].id;
  await audit("fm.rams_added", { type: "rams", id });
  return { id };
});
const ramsReview = action(z.object({ id: z.uuid(), to: z.enum(["approved", "rejected"]), note: text(1000) }), async ({ p, db, audit }, i) => {
  manager(p);
  const r = (await db.query("select * from rams where id = $1 for update", [i.id])).rows[0];
  if (!r) throw notFoundError("Those RAMS");
  siteOk(p, r.site_id);
  if (r.submitted_by === p.id) throw refuse("Someone else has to review RAMS you added");
  if (i.to === "rejected" && i.note.length < 5) throw new HttpError(400, "Say what needs changing", { issues: [{ path: "note", message: "Say what needs changing" }] });
  await db.query("update rams set status = $2, review_note = $3, reviewed_by = $4, reviewed_at = now() where id = $1", [i.id, i.to, i.note, p.id]);
  await audit(`fm.rams_${i.to}`, { type: "rams", id: i.id });
});
const permitInput = z.object({ id: z.uuid().optional(), siteId: z.uuid("Choose a site"), contractorId: opt, ramsId: opt, type: z.enum(permitTypes, "Choose the type of work"), description: z.string().trim().min(2, "Describe the work").max(2000), location: text(200), fromDate: z.iso.date("Enter the start date"), fromTime: z.string().regex(/^\d{2}:\d{2}$/, "Enter the start time"), untilDate: z.iso.date("Enter the end date"), untilTime: z.string().regex(/^\d{2}:\d{2}$/, "Enter the end time"), fireWatch: z.boolean().default(false), isolationConfirmed: z.boolean().default(false), asbestosSignOff: z.boolean().default(false) });
const permitSave = action(permitInput, async ({ p, db, audit }, i) => {
  manager(p); siteOk(p, i.siteId);
  const from = fromLondon(i.fromDate, i.fromTime), until = fromLondon(i.untilDate, i.untilTime);
  if (until <= from) throw new HttpError(400, "The end must be after the start", { issues: [{ path: "untilTime", message: "The end must be after the start" }] });
  if (+until - +from > 14 * 86_400_000) throw new HttpError(400, "A permit can last up to 14 days. Issue a new one after that.", { issues: [{ path: "untilDate", message: "Up to 14 days" }] });
  const args = [i.siteId, i.contractorId ?? null, i.ramsId ?? null, i.type, i.description, i.location, from, until, i.fireWatch, i.isolationConfirmed, i.asbestosSignOff];
  let id = i.id;
  if (id) { if (!(await db.query("update permits_to_work set site_id = $2, contractor_id = $3, rams_id = $4, type = $5, description = $6, location = $7, valid_from = $8, valid_until = $9, fire_watch = $10, isolation_confirmed = $11, asbestos_signoff = $12 where id = $1 and status = 'draft' returning id", [id, ...args])).rowCount) throw new HttpError(409, "Only a draft permit can be changed"); }
  else id = (await db.query("insert into permits_to_work (reference, site_id, contractor_id, rams_id, type, description, location, valid_from, valid_until, fire_watch, isolation_confirmed, asbestos_signoff, created_by) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) returning id", [await newReference(db, "permits_to_work", "PTW"), ...args, p.id])).rows[0].id as string;
  await audit(i.id ? "fm.permit_changed" : "fm.permit_drafted", { type: "permit", id }, { type: i.type });
  return { id };
});
/** Why this permit may not go live, from the records as they stand. */
export async function permitGate(db: PoolClient, permit: Record<string, unknown>): Promise<string[]> {
  const c = permit.contractor_id ? (await db.query("select insurance_expires::text as ins, is_security, acs_approved, active from fm_contractors where id = $1", [permit.contractor_id])).rows[0] : null;
  const r = permit.rams_id ? (await db.query("select status, valid_until::text as until, site_id, contractor_id from rams where id = $1", [permit.rams_id])).rows[0] : null;
  const survey = (await db.query("select 1 from asbestos_register where site_id = $1 and risk_score >= 10 and not rd_survey_completed limit 1", [permit.site_id])).rowCount;
  const out = evaluatePermitGate({ type: permit.type as (typeof permitTypes)[number], today: today(), contractor: c ? { insuranceExpires: c.ins, isSecurity: c.is_security, acsApproved: c.acs_approved, active: c.active } : null, rams: r ? { status: r.status, validUntil: r.until } : null, fireWatch: permit.fire_watch === true, isolationConfirmed: permit.isolation_confirmed === true, asbestosSignOff: permit.asbestos_signoff === true, asbestosNeedsSurvey: !!survey });
  if (r && (r.site_id !== permit.site_id || r.contractor_id !== permit.contractor_id)) out.push("The RAMS are for a different site or contractor.");
  return out;
}
const permitActivate = action(z.object({ id: z.uuid() }), async ({ p, db, audit }, i) => {
  manager(p);
  const t = (await db.query("select * from permits_to_work where id = $1 for update", [i.id])).rows[0];
  if (!t) throw notFoundError("That permit");
  siteOk(p, t.site_id);
  if (t.status !== "draft") throw new HttpError(409, "Only a draft permit can be issued");
  if (t.created_by === p.id) throw refuse("Someone else has to issue a permit you drafted");
  if (new Date(t.valid_until) <= new Date()) throw new HttpError(409, "This permit's time has already passed. Change the times first.");
  const gate = await permitGate(db, t);
  if (gate.length) throw new HttpError(409, `This permit cannot go live: ${gate.join(" ")}`, { code: "permit_gate", issues: gate.map((message) => ({ path: "gate", message })) });
  await db.query("update permits_to_work set status = 'active', activated_by = $2, activated_at = now() where id = $1", [i.id, p.id]);
  await notify(db, p.organisationId, await peopleCovering(db, t.site_id, ["controller", "supervisor"]), { title: `Permit live: ${t.type}`, body: `${t.reference}${t.location ? `, ${t.location}` : ""}. Until ${new Date(t.valid_until).toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "short", timeStyle: "short" })}.`, href: "/control" });
  await audit("fm.permit_issued", { type: "permit", id: i.id }, { type: t.type });
});
const permitClose = action(z.object({ id: z.uuid(), cancel: z.boolean().default(false), note: text(1000) }), async ({ p, db, audit }, i) => {
  manager(p);
  const t = (await db.query("select * from permits_to_work where id = $1 for update", [i.id])).rows[0];
  if (!t) throw notFoundError("That permit");
  siteOk(p, t.site_id);
  if (i.cancel ? !["draft", "active"].includes(t.status) : t.status !== "active") throw new HttpError(409, "That permit is not open");
  await db.query("update permits_to_work set status = $2, closed_by = $3, closed_at = now() where id = $1", [i.id, i.cancel ? "cancelled" : "closed", p.id]);
  await audit(i.cancel ? "fm.permit_cancelled" : "fm.permit_closed", { type: "permit", id: i.id }, { note: i.note || undefined });
});

// ----------------------------------------------------------------------------------------------------- Asbestos, water, F-Gas
const asbestosSave = action(z.object({ siteId: z.uuid("Choose a site"), zone: z.string().trim().min(1, "Where is it?").max(160), material: z.string().trim().min(1, "What is the material?").max(160), productType: text(80), riskScore: z.coerce.number().int().min(0).max(24), condition: text(80), action: text(500), reinspectOn: date, rdSurveyCompleted: z.boolean().default(false) }), async ({ p, db, audit }, i) => {
  manager(p); siteOk(p, i.siteId);
  const id = (await db.query("insert into asbestos_register (site_id, zone, material, product_type, risk_score, condition, action, reinspect_on, rd_survey_completed, created_by) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id", [i.siteId, i.zone, i.material, i.productType, i.riskScore, i.condition, i.action, i.reinspectOn, i.rdSurveyCompleted, p.id])).rows[0].id;
  await audit("fm.asbestos_added", { type: "asbestos", id }, { risk: i.riskScore });
  return { id };
});
/** A water reading, judged here. A failed reading always raises a P2 work order and tells the site's supervisors. */
const waterLog = action(z.object({ siteId: z.uuid("Choose a site"), assetId: opt, outlet: z.string().trim().min(1, "Which outlet?").max(120), outletType: z.enum(["cold", "hot", "tmv"]), tempC: z.coerce.number().min(-10).max(100) }), async ({ p, db, audit }, i) => {
  need(p, "record.create", "fm"); siteOk(p, i.siteId);
  const v = evaluateWaterTemp(i.outletType, i.tempC);
  const wo = v.compliant ? null : await raiseWorkOrder(db, p.organisationId, { siteId: i.siteId, assetId: i.assetId, title: `Water temperature failed: ${i.outlet}`, detail: `${i.tempC}°C at ${i.outlet}. ${v.rule}. Flush, re-test, and check the system under the written scheme.`, priority: "P2", source: "legionella_alert", raisedBy: p.id });
  const id = (await db.query("insert into legionella_logs (site_id, asset_id, outlet, outlet_type, temp_c, compliant, taken_by, work_order_id) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id", [i.siteId, i.assetId ?? null, i.outlet, i.outletType, i.tempC, v.compliant, p.id, wo?.id ?? null])).rows[0].id;
  await audit("fm.water_logged", { type: "legionella_log", id }, { compliant: v.compliant });
  return { compliant: v.compliant, rule: v.rule, workOrder: wo?.reference ?? null };
});
const refrigerants = Object.keys(gwp) as [Refrigerant, ...Refrigerant[]];
const fgasSave = action(z.object({ id: z.uuid().optional(), siteId: z.uuid("Choose a site"), assetId: opt, name: z.string().trim().min(2, "Name the system").max(160), refrigerant: z.enum(refrigerants, "Choose the refrigerant"), chargeKg: z.coerce.number().positive("Enter the charge").max(100_000), leakDetection: z.boolean().default(false), lastCheckOn: date }), async ({ p, db, audit }, i) => {
  manager(p); siteOk(p, i.siteId);
  const f = calculateFGas(i.refrigerant, i.chargeKg, i.leakDetection), next = f.intervalMonths && i.lastCheckOn ? nextDue(i.lastCheckOn, { months: f.intervalMonths }) : null;
  const args = [i.siteId, i.assetId ?? null, i.name, i.refrigerant, i.chargeKg, gwp[i.refrigerant], f.co2eTonnes, i.leakDetection, f.intervalMonths, i.lastCheckOn, next];
  const r = i.id ? await db.query("update fgas_assets set site_id = $2, asset_id = $3, name = $4, refrigerant = $5, charge_kg = $6, gwp = $7, co2e_tonnes = $8, leak_detection = $9, interval_months = $10, last_check_on = $11, next_check_on = $12 where id = $1 returning id", [i.id, ...args])
    : await db.query("insert into fgas_assets (site_id, asset_id, name, refrigerant, charge_kg, gwp, co2e_tonnes, leak_detection, interval_months, last_check_on, next_check_on) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning id", args);
  if (!r.rowCount) throw notFoundError("That system");
  await audit("fm.fgas_saved", { type: "fgas_asset", id: r.rows[0].id }, { tonnes: f.co2eTonnes });
  return { id: r.rows[0].id, ...f, nextCheck: next };
});

export const fmActions = {
  "fm.contractor": contractorSave, "fm.asset": assetSave, "fm.schedule": scheduleSave, "fm.schedule_done": scheduleDone, "fm.work_order": woRaise, "fm.work_order_move": woMove,
  "fm.rams": ramsSave, "fm.rams_review": ramsReview, "fm.permit": permitSave, "fm.permit_issue": permitActivate, "fm.permit_close": permitClose, "fm.asbestos": asbestosSave, "fm.water": waterLog, "fm.fgas": fgasSave,
};

// ---------------------------------------------------------------------------------------------------------------------------- Reading
const pageSize = 50;
export type FmQuery = { tab?: string; site?: string; q?: string; status?: string; page?: string };
/** The facilities overview: figures that matter, then one register at a time, filtered, searched and paged. */
export const fmOverview = (p: Principal, q: FmQuery) => inTenant(p, async ({ db }) => {
  manager(p);
  const sites = (await db.query("select id, name from sites where active and ($1 or id = any($2::uuid[])) order by name", [p.role === "administrator", p.siteIds])).rows as { id: string; name: string }[];
  const siteIds = q.site && sites.some((s) => s.id === q.site) ? [q.site] : sites.map((s) => s.id), now = today(), soon = addDays(now, 30);
  const one = async (sql: string, args: unknown[] = []) => (await db.query(sql, [siteIds, ...args])).rows[0];
  const kpi = {
    overduePpm: (await one("select count(*)::int as n from statutory_schedules where active and site_id = any($1) and (next_due_on is null or next_due_on < $2)", [now])).n as number,
    dueSoonPpm: (await one("select count(*)::int as n from statutory_schedules where active and site_id = any($1) and next_due_on between $2 and $3", [now, soon])).n as number,
    openWork: (await one("select count(*)::int as n from work_orders where status <> 'closed' and site_id = any($1)")).n as number,
    breached: (await one("select count(*)::int as n from work_orders where status <> 'closed' and sla_due_at < now() and site_id = any($1)")).n as number,
    urgent: (await one("select count(*)::int as n from work_orders where status <> 'closed' and priority in ('P1', 'P2') and site_id = any($1)")).n as number,
    livePermits: (await one("select count(*)::int as n from permits_to_work where status = 'active' and site_id = any($1)")).n as number,
    overduePermits: (await one("select count(*)::int as n from permits_to_work where status = 'active' and valid_until < now() and site_id = any($1)")).n as number,
    waterFails: (await one("select count(*)::int as n from legionella_logs where not compliant and taken_at > now() - interval '30 days' and site_id = any($1)")).n as number,
    insuranceLapsed: (await db.query("select count(*)::int as n from fm_contractors where active and (insurance_expires is null or insurance_expires < $1)", [now])).rows[0].n as number,
  };
  const tab = ["ppm", "work", "permits", "assets", "contractors", "water", "asbestos", "fgas"].includes(q.tab ?? "") ? q.tab! : "ppm";
  const page = Math.max(1, Number(q.page ?? 1) || 1), search = (q.q ?? "").trim().replace(/^VARDREN-ASSET:/i, "").slice(0, 80), like = `%${search.replace(/[%_\\]/g, "\\$&")}%`;
  const paged = async (sql: string, args: unknown[]) => {
    const rows = (await db.query(`${sql} limit ${pageSize + 1} offset ${(page - 1) * pageSize}`, args)).rows;
    return { rows: rows.slice(0, pageSize), more: rows.length > pageSize };
  };
  let data: { rows: Record<string, unknown>[]; more: boolean };
  if (tab === "ppm") data = await paged(`select s.*, to_char(s.next_due_on, 'YYYY-MM-DD') as due, to_char(s.last_done_on, 'YYYY-MM-DD') as done, x.name as site, a.name as asset, a.tag from statutory_schedules s join sites x on x.id = s.site_id left join fm_assets a on a.id = s.asset_id
    where s.active and s.site_id = any($1) and ($2 = '' or s.title ilike $3 or a.tag ilike $3) and ($4 = '' or ($4 = 'overdue' and (s.next_due_on is null or s.next_due_on < $5)) or ($4 = 'due_soon' and s.next_due_on between $5 and $6)) order by s.next_due_on nulls first, s.title`, [siteIds, search, like, q.status ?? "", now, soon]);
  else if (tab === "work") data = await paged(`select w.*, x.name as site, a.tag, c.name as contractor, pe.display_name as assignee, (w.status <> 'closed' and w.sla_due_at < now()) as breached from work_orders w join sites x on x.id = w.site_id left join fm_assets a on a.id = w.asset_id left join fm_contractors c on c.id = w.contractor_id left join people pe on pe.id = w.assigned_to
    where w.site_id = any($1) and ($2 = '' or w.title ilike $3 or w.reference ilike $3) and (case when $4 = '' then w.status <> 'closed' when $4 = 'all' then true else w.status = $4 end) order by (w.status = 'closed'), w.priority, w.sla_due_at`, [siteIds, search, like, q.status ?? ""]);
  else if (tab === "permits") data = await paged(`select t.*, x.name as site, c.name as contractor, r.title as rams, r.status as rams_status, cb.display_name as drafted, ab.display_name as issued from permits_to_work t join sites x on x.id = t.site_id left join fm_contractors c on c.id = t.contractor_id left join rams r on r.id = t.rams_id left join people cb on cb.id = t.created_by left join people ab on ab.id = t.activated_by
    where t.site_id = any($1) and ($2 = '' or t.description ilike $3 or t.reference ilike $3) and (case when $4 = '' then t.status in ('draft', 'active') else t.status = $4 end) order by (t.status = 'active') desc, t.valid_from desc`, [siteIds, search, like, q.status ?? ""]);
  else if (tab === "assets") data = await paged(`select a.*, x.name as site from fm_assets a join sites x on x.id = a.site_id where a.active and a.site_id = any($1) and ($2 = '' or a.name ilike $3 or a.tag ilike $3 or a.category ilike $3) order by x.name, a.building, a.zone, a.name`, [siteIds, search, like]);
  else if (tab === "contractors") data = await paged(`select c.*, to_char(c.insurance_expires, 'YYYY-MM-DD') as insurance, (select count(*)::int from rams r where r.contractor_id = c.id and r.status = 'pending') as rams_pending from fm_contractors c where c.active and ($2 = '' or c.name ilike $3 or c.trade ilike $3) and $1::uuid[] is not null order by c.name`, [siteIds, search, like]);
  else if (tab === "water") data = await paged(`select l.*, x.name as site, w.reference as work_order from legionella_logs l join sites x on x.id = l.site_id left join work_orders w on w.id = l.work_order_id where l.site_id = any($1) and ($2 = '' or l.outlet ilike $3) and ($4 = '' or ($4 = 'failed' and not l.compliant)) order by l.taken_at desc`, [siteIds, search, like, q.status ?? ""]);
  else if (tab === "asbestos") data = await paged(`select b.*, to_char(b.reinspect_on, 'YYYY-MM-DD') as reinspect, x.name as site from asbestos_register b join sites x on x.id = b.site_id where b.site_id = any($1) and ($2 = '' or b.zone ilike $3 or b.material ilike $3) order by b.risk_score desc, b.zone`, [siteIds, search, like]);
  else data = await paged(`select f.*, to_char(f.next_check_on, 'YYYY-MM-DD') as next_check, x.name as site from fgas_assets f join sites x on x.id = f.site_id where f.site_id = any($1) and ($2 = '' or f.name ilike $3) order by f.next_check_on nulls last`, [siteIds, search, like]);
  const contractors = (await db.query("select id, name, is_security, acs_approved, to_char(insurance_expires, 'YYYY-MM-DD') as insurance from fm_contractors where active order by name")).rows;
  const rams = (await db.query("select r.id, r.title, r.status, r.site_id, r.contractor_id, c.name as contractor from rams r join fm_contractors c on c.id = r.contractor_id where r.site_id = any($1) order by r.created_at desc limit 200", [siteIds])).rows;
  const assets = (await db.query("select id, name, tag, site_id from fm_assets where active and site_id = any($1) order by name limit 500", [siteIds])).rows;
  const people = (await db.query("select id, display_name as name from people where active and role <> 'officer' order by display_name")).rows;
  const gates = tab === "permits" ? Object.fromEntries(await Promise.all(data.rows.filter((r) => r.status === "draft").map(async (r) => [r.id as string, await permitGate(db, r)]))) : {};
  return { sites, site: q.site ?? "", tab, page, search, status: q.status ?? "", kpi, data, contractors, rams, assets, people, gates, today: now };
});

/** Live permits for the control room, with any that have run past their end time first. */
export const livePermits = (p: Principal) => inTenant(p, async ({ db }) => {
  if (!p.has("fm") || !p.can("live.read")) return [];
  return (await db.query("select t.id, t.reference, t.type, t.location, t.valid_until, t.valid_until < now() as overdue, x.name as site, c.name as contractor from permits_to_work t join sites x on x.id = t.site_id left join fm_contractors c on c.id = t.contractor_id where t.status = 'active' and t.site_id = any($1) order by t.valid_until", [p.siteIds])).rows as { id: string; reference: string; type: string; location: string; valid_until: Date; overdue: boolean; site: string; contractor: string | null }[];
});

// ------------------------------------------------------------------------------------------------------------------- Background sweeps
/** Every minute: live permits past their end time raise one alert to the control room and the site's supervisors. */
export async function sweepPermits(db: PoolClient, org: string): Promise<number> {
  const late = (await db.query("update permits_to_work set overdue_alerted_at = now() where status = 'active' and valid_until < now() and overdue_alerted_at is null returning id, reference, type, site_id, location")).rows;
  for (const t of late) await notify(db, org, await peopleCovering(db, t.site_id, ["controller", "supervisor", "administrator"]), { title: `Permit overrunning: ${t.type}`, body: `${t.reference}${t.location ? `, ${t.location}` : ""} has passed its end time and is still open. Check the work has stopped, then close or reissue it.`, href: "/control" });
  return late.length;
}
/** Each morning: maintenance overdue or due within 30 days, lapsed contractor insurance, and F-Gas checks, to the people who manage each site. */
export async function chaseFacilities(db: PoolClient, org: string): Promise<Record<string, number>> {
  const now = today(), soon = addDays(now, 30);
  const due = (await db.query("select site_id, count(*) filter (where next_due_on is null or next_due_on < $1)::int as overdue, count(*) filter (where next_due_on between $1 and $2)::int as soon from statutory_schedules where active group by site_id", [now, soon])).rows.filter((r) => r.overdue || r.soon);
  for (const d of due) await notify(db, org, await peopleCovering(db, d.site_id, ["supervisor", "administrator"]), { title: "Statutory maintenance", body: [d.overdue && `${d.overdue} overdue`, d.soon && `${d.soon} due within 30 days`].filter(Boolean).join(", "), href: "/office/fm?tab=ppm" });
  const lapsed = (await db.query("select count(*)::int as n from fm_contractors where active and insurance_expires between $1::date - 1 and $1::date", [now])).rows[0].n;
  if (lapsed) await notify(db, org, await peopleCovering(db, null, ["administrator"]), { title: "Contractor insurance has run out", body: `${lapsed} contractor${lapsed === 1 ? "" : "s"}. They cannot be given permits until it is renewed.`, href: "/office/fm?tab=contractors" });
  const fgas = (await db.query("select count(*)::int as n from fgas_assets where next_check_on between $1 and $2", [now, addDays(now, 14)])).rows[0].n;
  return { ppmSites: due.length, insuranceLapsed: lapsed, fgasDue: fgas };
}

/** Assets at the person's sites, for printing QR labels. The label carries only the tag, so a photo of it gives nothing away. */
export const assetTags = (p: Principal) => inTenant(p, async ({ db }) => {
  manager(p);
  return (await db.query("select a.id, a.tag, a.name, a.building, a.zone, s.name as site from fm_assets a join sites s on s.id = a.site_id where a.active and a.site_id = any($1::uuid[]) order by s.name, a.building, a.zone, a.tag", [p.siteIds])).rows as { id: string; tag: string; name: string; building: string; zone: string; site: string }[];
});
