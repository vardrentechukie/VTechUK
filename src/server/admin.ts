import "server-only";
import { planIds, planOf } from "@/domain/plans";
import { MONTHS } from "@/domain/leave";
import type { Letter } from "@/domain/letter";
import { createHash, randomInt } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { cleared, modules, personalGrants, roles, type Role } from "@/domain/access";
import type { Stage } from "@/domain/people";
import { regions } from "@/domain/bank-holidays";
import { action, inTenant, limit, writeAudit } from "./action";
import { platformPool, withTenant } from "./db";
import { HttpError, notFoundError, refuse } from "./errors";
import { clearSecondFactor, invitation, prepareTemporary, setTemporaryPassword, temporaryHours } from "./identity";
import { notify, peopleCovering } from "./notify";
import { platformPasswordActions, removeAdminApp, setTemporary } from "./passwords";
import { need, needRecentSignIn, type PlatformAdmin, type Principal } from "./principal";
import { domainActions } from "./tenant/domain-admin";

export type PersonRow = { id: string; employee_no: string; display_name: string; email: string; job_title: string; role: Role; capabilities: string[]; site_ids: string[]; opted_out_on: string | null; team: string; starts_on: string | null; ends_on: string | null; active: boolean; stage: Stage; primary_site: string | null; version: number; joined: boolean; /** Has an authenticator app. */ app: boolean };
export const listPeople = (p: Principal) => inTenant(p, async ({ db }) => {
  if (p.role === "officer") throw refuse();
  return (await db.query<PersonRow>("select id, employee_no, display_name, email, job_title, role, capabilities, site_ids, to_char(opted_out_on, 'YYYY-MM-DD') as opted_out_on, team, to_char(starts_on, 'YYYY-MM-DD') as starts_on, to_char(ends_on, 'YYYY-MM-DD') as ends_on, active, stage, primary_site, version, exists (select 1 from logins l where l.person_id = people.id and l.last_sign_in_at is not null) as joined, exists (select 1 from logins l where l.person_id = people.id and l.totp_on_at is not null) as app from people where $1 or id = $2 or site_ids && $3::uuid[] order by active desc, display_name", [p.role === "administrator", p.id, p.siteIds])).rows;
});
export const allSites = (p: Principal) => inTenant(p, async ({ db }) => (await db.query("select id, name, address, active, licence_type, induction_required, latitude, longitude, radius_metres, lone_minutes, clockin_check, required_training, no_conditional, vulnerable, keyholding, sia_in_house, expected_capacity, height_metres::float, storeys, residential_units, responsible_person, auto_approve_shifts, auto_approve_tolerance_minutes, require_geofence_for_auto_approve from sites order by active desc, name")).rows as { id: string; name: string; address: string; active: boolean; licence_type: string; induction_required: boolean; latitude: number | null; longitude: number | null; radius_metres: number; lone_minutes: number | null; clockin_check: boolean; expected_capacity: number | null; height_metres: number | null; storeys: number | null; residential_units: number; responsible_person: string; auto_approve_shifts: boolean; auto_approve_tolerance_minutes: number; require_geofence_for_auto_approve: boolean }[]);

const email = z.email("Enter a work email").transform((e) => e.toLowerCase());
const day = z.iso.date().nullish().or(z.literal("").transform(() => null));
const inOrder = (i: { startsOn?: string | null; endsOn?: string | null }) => { if (i.startsOn && i.endsOn && i.endsOn < i.startsOn) throw new HttpError(400, "The last day is before the first", { issues: [{ path: "endsOn", message: "The last day is before the first" }] }); };
const personInput = { employeeNo: z.string().trim().max(40).default(""), displayName: z.string().trim().min(2).max(120), jobTitle: z.string().trim().max(100).default(""), role: z.enum(roles), capabilities: z.array(z.enum(personalGrants.map(([c]) => c) as [string, ...string[]])).default([]), siteIds: z.array(z.uuid()).default([]), optedOutOn: day, team: z.string().trim().max(60).default(""), startsOn: day, endsOn: day };
export async function queueInvite(db: PoolClient, org: string, to: string, person: string, name: string, slug: string, link: string, temporary = false) {
  await db.query("insert into outbox (organisation_id, channel, payload) values ($1, 'email', $2)", [org, JSON.stringify({ to, subject: `You have been added to Vardren by ${name}`, kind: "Invitation", name: person, heading: `Welcome to Vardren`, text: `${name} has set up a Vardren account for you.\n\n${temporary ? `Vardren has set a temporary password for you and will give it to you. It is not in this email. Sign in with it and choose your own within ${temporaryHours} hours.\n\nYou can also skip it and choose your password now.` : "Choose your password to get started."} The button below works once, for seven days. After that, use “Forgotten it?” on the sign-in page.`,
    facts: [["Organisation", name], ["Organisation code", slug], ["Your email", to], ["Sign-in page", `${process.env.PUBLIC_URL ?? ""}/login`]], action: "Choose your password", link, warning: "Please keep your organisation code safe. You need it to sign in. If you were not expecting this invitation, you can ignore this email." } satisfies Letter & { to: string })]);
}
/** Medical and intelligence clearance is asked for by one administrator and agreed by another. Returns what can be given straight away. */
export async function askClearance(db: PoolClient, p: Principal, personId: string, name: string, wanted: string[], has: string[]): Promise<string[]> {
  for (const c of wanted.filter((x) => cleared.includes(x) && !has.includes(x))) {
    const added = await db.query("insert into clearance_requests (organisation_id, person_id, capability, requested_by) values ($1, $2, $3, $4) on conflict do nothing", [p.organisationId, personId, c, p.id]);
    if (added.rowCount) await notify(db, p.organisationId, (await peopleCovering(db, null, ["administrator"])).filter((x) => x !== p.id && x !== personId), { title: "Clearance needs a second administrator", body: name, href: "/office/people" });
  }
  return wanted.filter((x) => !cleared.includes(x) || has.includes(x));
}
export const clearanceWaiting = (p: Principal) => inTenant(p, async ({ db }) => (await db.query("select c.id, c.capability, c.requested_by, c.person_id, c.created_at, x.display_name as name, r.display_name as asked_by from clearance_requests c join people x on x.id = c.person_id join people r on r.id = c.requested_by where c.status = 'requested' order by c.created_at")).rows as { id: string; capability: string; requested_by: string; person_id: string; created_at: Date; name: string; asked_by: string }[]);
const clearance = action(z.object({ id: z.uuid(), to: z.enum(["approved", "refused"]) }), async ({ p, db, audit }, { id, to }) => {
  need(p, "admin.manage");
  const c = (await db.query("select * from clearance_requests where id = $1 and status = 'requested' for update", [id])).rows[0];
  if (!c) throw notFoundError("That request");
  if (to === "approved") {
    needRecentSignIn(p);
    if (c.requested_by === p.id || c.person_id === p.id) throw refuse("Another administrator has to agree this");
    await db.query("update people set capabilities = array(select distinct unnest(capabilities || $2::text)) where id = $1", [c.person_id, c.capability]);
  }
  await db.query("update clearance_requests set status = $2, decided_by = $3 where id = $1", [id, to, p.id]);
  await audit(`clearance.${to}`, { type: "person", id: c.person_id }, { capability: c.capability });
});
/** Seats and sites are limited only if the plan says so. */
export async function seatsLeft(db: PoolClient, p: Principal, what: "seat" | "site"): Promise<number | null> {
  const r = (await db.query(what === "seat" ? "select seat_limit as cap, (select count(*)::int from people where active and role = 'officer') as n from organisations where id = $1" : "select site_limit as cap, (select count(*)::int from sites where active) as n from organisations where id = $1", [p.organisationId])).rows[0];
  return r.cap === null ? null : Math.max(0, r.cap - r.n);
}
/** Plans are priced by active officers, so office staff, supervisors and controllers never count against them. Sites have their own limit. */
export async function underLimit(db: PoolClient, p: Principal, what: "seat" | "site", role?: string) {
  if (what === "seat" && role !== "officer") return;
  const r = (await db.query(what === "seat" ? "select seat_limit as cap, (select count(*)::int from people where active and role = 'officer') as n from organisations where id = $1" : "select site_limit as cap, (select count(*)::int from sites where active) as n from organisations where id = $1", [p.organisationId])).rows[0];
  if (r.cap !== null && r.n >= r.cap) throw new HttpError(409, `Your plan covers ${r.cap} active ${what === "seat" ? (r.cap === 1 ? "officer" : "officers") : r.cap === 1 ? "site" : "sites"}, and all are in use. Contact Vardren to move to a bigger plan.`);
}
const invite = action(z.object({ email, ...personInput }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage");
  if (i.role === "administrator") needRecentSignIn(p);
  inOrder(i);
  await underLimit(db, p, "seat", i.role);
  if ((await db.query("select 1 from people where email = $1", [i.email])).rowCount) throw new HttpError(409, "Someone with that email is already here");
  const slots = (await db.query("select count(*)::int as n from sites where id = any($1::uuid[])", [i.siteIds])).rows[0].n;
  if (slots !== new Set(i.siteIds).size) throw new HttpError(400, "Choose sites from the list");
  const { rows } = await db.query("insert into people (organisation_id, email, display_name, job_title, role, capabilities, site_ids, opted_out_on, employee_no, team, starts_on, ends_on) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) returning id", [p.organisationId, i.email, i.displayName, i.jobTitle, i.role, i.capabilities.filter((c) => !cleared.includes(c)), i.siteIds, i.optedOutOn ?? null, i.employeeNo, i.team, i.startsOn ?? null, i.endsOn ?? null]);
  await askClearance(db, p, rows[0].id, i.displayName, i.capabilities, []);
  await queueInvite(db, p.organisationId, i.email, i.displayName, p.organisationName, p.organisationSlug, await invitation(db, p.organisationId, rows[0].id));
  await audit("person.invited", { type: "person", id: rows[0].id }, { role: i.role });
  return { id: rows[0].id };
});
/** Their phone, sessions and links stop at once, and whoever runs their sites is told which shifts need cover. */
export async function endAccess(db: PoolClient, p: Principal, id: string, name: string, why = "someone has left") {
  await db.query("delete from push_subscriptions where person_id = $1", [id]);
  for (const s of (await db.query("select distinct site_id from shifts where person_id = $1 and status in ('draft', 'scheduled') and starts_at > now()", [id])).rows) await notify(db, p.organisationId, (await peopleCovering(db, s.site_id, ["supervisor"])).filter((x) => x !== p.id), { title: `Shifts need cover: ${why}`, body: name, href: `/office/people/${id}` });
  // Every request checks that they still work here. Ending sessions and links as well means nothing comes back to life if they return.
  for (const t of ["sessions", "sign_in_steps"]) await db.query(`delete from ${t} where person_id = $1`, [id]);
}
export const update = action(z.object({ id: z.uuid(), ...personInput, active: z.boolean() }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage");
  needRecentSignIn(p);
  inOrder(i);
  const before = (await db.query("select * from people where id = $1 for update", [i.id])).rows[0];
  if (!before) throw notFoundError("That person");
  if (i.id === p.id && (!i.active || i.role !== "administrator")) throw new HttpError(409, "You cannot remove your own administrator access. Ask another administrator.");
  if (i.active && i.role === "officer" && (!before.active || before.role !== "officer")) await underLimit(db, p, "seat", "officer");
  const caps = await askClearance(db, p, i.id, i.displayName, i.capabilities, before.capabilities);
  await db.query("update people set display_name = $2, job_title = $3, role = $4, capabilities = $5, site_ids = $6, active = $7, opted_out_on = $8, employee_no = $9, team = $10, starts_on = $11, ends_on = $12 where id = $1", [i.id, i.displayName, i.jobTitle, i.role, caps, i.siteIds, i.active, i.optedOutOn ?? null, i.employeeNo, i.team, i.startsOn ?? null, i.endsOn ?? null]);
  if (before.active && !i.active) await endAccess(db, p, i.id, i.displayName);
  await audit("person.changed", { type: "person", id: i.id }, { before: { role: before.role, capabilities: before.capabilities, sites: before.site_ids, active: before.active }, after: { role: i.role, capabilities: caps, sites: i.siteIds, active: i.active } });
});
const inviteAgain = action(z.object({ id: z.uuid() }), async ({ p, db, audit }, { id }) => {
  need(p, "admin.manage");
  const x = (await db.query("select email, display_name from people where id = $1 and active", [id])).rows[0];
  if (!x) throw notFoundError("That person");
  await limit(`invite:${id}`, 5, 3600);
  await queueInvite(db, p.organisationId, x.email, x.display_name, p.organisationName, p.organisationSlug, await invitation(db, p.organisationId, id));
  await audit("person.invited_again", { type: "person", id });
});
const resetApp = action(z.object({ id: z.uuid() }), async ({ p, db, audit }, { id }) => {
  need(p, "admin.manage");
  needRecentSignIn(p);
  if (id === p.id) throw new HttpError(409, "Use “Your sign-in” to change your own");
  await clearSecondFactor(db, p.organisationId, id, p.name);
  await audit("mfa.reset", { type: "person", id });
});
const site = action(z.object({ id: z.uuid().optional(), name: z.string().trim().min(2).max(120), address: z.string().trim().max(300).default(""), active: z.boolean().default(true), licenceType: z.string().max(80).default(""), siaInHouse: z.boolean().default(false), inductionRequired: z.boolean().default(false), place: z.string().trim().default("").transform((v, ctx) => { if (!v) return null; const m = /^(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/.exec(v); if (!m || Math.abs(+m[1]) > 90 || Math.abs(+m[2]) > 180) { ctx.addIssue({ code: "custom", message: "Use latitude, then longitude, such as 51.50135, -0.14189" }); return z.NEVER; } return { lat: +m[1], lng: +m[2] }; }), radiusMetres: z.coerce.number().int().min(50).max(5000).default(200), loneMinutes: z.union([z.literal("").transform(() => null), z.coerce.number().int().min(5).max(720)]).nullish(), clockinCheck: z.boolean().default(false), requiredTraining: z.preprocess((v) => (typeof v === "string" ? v.split(/[\n,]/) : v), z.array(z.string().trim().max(80)).max(20)).transform((a) => a.filter(Boolean)).default([]), noConditional: z.boolean().default(false), vulnerable: z.boolean().default(false), keyholding: z.boolean().default(false) }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage");
  if (i.active && (!i.id || (await db.query("select 1 from sites where id = $1 and not active", [i.id])).rowCount)) await underLimit(db, p, "site");
  const { rows } = i.id ? await db.query("update sites set name = $2, address = $3, active = $4, licence_type = $5, induction_required = $6, latitude = $7, longitude = $8, radius_metres = $9, lone_minutes = $10, clockin_check = $11, required_training = $12, no_conditional = $13, vulnerable = $14, keyholding = $15, sia_in_house = $16 where id = $1 returning id", [i.id, i.name, i.address, i.active, i.licenceType, i.inductionRequired, i.place?.lat ?? null, i.place?.lng ?? null, i.radiusMetres, i.loneMinutes ?? null, i.clockinCheck, i.requiredTraining, i.noConditional, i.vulnerable, i.keyholding, i.siaInHouse])
    : await db.query("insert into sites (organisation_id, name, address, licence_type, induction_required, latitude, longitude, radius_metres, lone_minutes, clockin_check, required_training, no_conditional, vulnerable, keyholding, sia_in_house) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) returning id", [p.organisationId, i.name, i.address, i.licenceType, i.inductionRequired, i.place?.lat ?? null, i.place?.lng ?? null, i.radiusMetres, i.loneMinutes ?? null, i.clockinCheck, i.requiredTraining, i.noConditional, i.vulnerable, i.keyholding, i.siaInHouse]);
  if (!rows[0]) throw notFoundError("That site");
  await audit(i.id ? "site.changed" : "site.created", { type: "site", id: rows[0].id }, { name: i.name, active: i.active });
});
const hashCode = (code: string) => createHash("sha256").update(code.toUpperCase().replace(/[^A-Z0-9]/g, "")).digest("hex");
const grant = action(z.object({ reason: z.string().trim().min(5, "Say what you need help with").max(300), hours: z.coerce.number().int().min(1).max(24) }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage");
  needRecentSignIn(p);
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const code = Array.from({ length: 16 }, () => letters[randomInt(letters.length)]).join("").replace(/(.{4})(?=.)/g, "$1-");
  const { rows } = await db.query("insert into support_grants (organisation_id, code_hash, reason, created_by, expires_at) values ($1, $2, $3, $4, now() + make_interval(hours => $5)) returning id", [p.organisationId, hashCode(code), i.reason, p.id, i.hours]);
  await audit("support.granted", { type: "support", id: rows[0].id }, { reason: i.reason, hours: i.hours });
  return { code: `${p.organisationSlug}/${code}` };
});
const revoke = action(z.object({ id: z.uuid() }), async ({ p, db, audit }, { id }) => {
  need(p, "admin.manage");
  await db.query("update support_grants set revoked_at = now() where id = $1 and revoked_at is null", [id]);
  await audit("support.revoked", { type: "support", id });
});
const settings = action(z.object({ controlPhone: z.string().trim().regex(/^[+0-9 ()-]{0,24}$/, "Enter a phone number"), escalateMinutes: z.coerce.number().int().min(1).max(60).default(10), assistMinutes: z.coerce.number().int().min(1).max(15).default(2), permanentPresence: z.boolean().default(false), maxShiftHours: z.coerce.number().min(4).max(24).default(13), lateMinutes: z.coerce.number().int().min(0).max(60).default(5), licenceCheckDays: z.coerce.number().int().min(1).max(90).default(30),
  quietHours: z.boolean().default(true), region: z.enum(regions.map(([r]) => r) as [string, ...string[]]).default("england-and-wales"), nightFrom: z.iso.time({ precision: -1 }).default("23:00"), nightTo: z.iso.time({ precision: -1 }).default("06:00"), clientSeesLog: z.boolean().default(false), clientSeesCompliance: z.boolean().default(false), leaveYearStart: z.enum(MONTHS).default("January"), applyOpen: z.boolean().default(false), applyRoles: z.string().trim().max(1000).default("Security officer"), applyIntro: z.string().trim().max(1500).default(""), onCostPercent: z.coerce.number().min(0, "Enter 0 to 100").max(100, "Enter 0 to 100").default(0),
  extraHolidays: z.string().trim().default("").transform((v, ctx) => { const days = v.split(/[\s,]+/).filter(Boolean); if (days.some((d) => !z.iso.date().safeParse(d).success)) { ctx.addIssue({ code: "custom", message: "Write each date as 2027-06-14" }); return z.NEVER; } return days; }) }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage");
  await db.query("update organisations set settings = settings || $2 where id = $1", [p.organisationId, JSON.stringify(i)]);
  await audit("organisation.settings_changed", { type: "organisation", id: p.organisationId }, i);
});
/** Email and alerts that could not be delivered after eight tries. Codes are never sent again, because they run out in minutes. */
export const failedMessages = (p: Principal) => inTenant(p, async ({ db }) => { need(p, "admin.manage"); return (await db.query("select channel, count(*)::int as n, max(last_error) as why from outbox where status = 'failed' and payload <> '{}'::jsonb group by channel order by channel")).rows as { channel: string; n: number; why: string | null }[]; });
const retryMessages = action(z.object({}), async ({ p, db, audit }) => {
  need(p, "admin.manage");
  const done = await db.query("update outbox set status = 'queued', attempts = 0, next_attempt_at = now() where status = 'failed' and payload <> '{}'::jsonb");
  await audit("messages.retried", undefined, { messages: done.rowCount });
});
/** What someone still has, or still has to do, before they leave. */
export const outstanding = (p: Principal, id: string) => inTenant(p, async ({ db }) => ({
  items: (await db.query("select id, kind, title from items where person_id = $1 and ((kind = 'equipment' and status = 'issued') or (kind = 'key' and status = 'out') or (kind = 'task' and status = 'open')) order by kind, title", [id])).rows as { id: string; kind: string; title: string }[],
  shifts: (await db.query("select h.id, h.starts_at, s.name as site from shifts h join sites s on s.id = h.site_id where h.person_id = $1 and h.status in ('draft', 'scheduled') and h.starts_at > now() order by h.starts_at limit 50", [id])).rows as { id: string; starts_at: Date; site: string }[],
}));
/** What Martyn's Law and the Building Safety Act ask about a site. Compliance or facilities managers can set it, as well as administrators. */
const count = z.union([z.literal("").transform(() => null), z.coerce.number().int().min(0).max(1_000_000)]).nullish();
const siteBuilding = action(z.object({ id: z.uuid(), expectedCapacity: count, heightMetres: z.union([z.literal("").transform(() => null), z.coerce.number().min(0).max(1000)]).nullish(), storeys: count, residentialUnits: z.union([z.literal("").transform(() => 0), z.coerce.number().int().min(0).max(100_000)]).default(0), responsiblePerson: z.string().trim().max(120).default("") }), async ({ p, db, audit }, i) => {
  if (!(p.can("admin.manage") || (p.can("compliance.manage") && p.siteIds.includes(i.id)) || (p.can("fm.manage") && p.has("fm") && p.siteIds.includes(i.id)))) throw notFoundError("That site");
  const r = await db.query("update sites set expected_capacity = $2, height_metres = $3, storeys = $4, residential_units = $5, responsible_person = $6 where id = $1 returning id", [i.id, i.expectedCapacity ?? null, i.heightMetres ?? null, i.storeys ?? null, i.residentialUnits ?? 0, i.responsiblePerson]);
  if (!r.rowCount) throw notFoundError("That site");
  await audit("site.building_changed", { type: "site", id: i.id }, { expectedCapacity: i.expectedCapacity ?? null });
});
export const adminActions = { "site.building": siteBuilding, "org.settings": settings, "person.invite": invite, "person.update": update, "person.invite_again": inviteAgain, "person.mfa_reset": resetApp, "clearance.decide": clearance, "messages.retry": retryMessages, "site.save": site, "support.grant": grant, "support.revoke": revoke };

export const planView = (p: Principal) => inTenant(p, async ({ db }) => (await db.query("select plan, seat_limit, site_limit, billing_url, price_note, (select count(*)::int from people where active) as people, (select count(*)::int from people where active and role = 'officer') as officers, (select count(*)::int from sites where active) as sites from organisations where id = $1", [p.organisationId])).rows[0] as { officers: number; plan: string; seat_limit: number | null; site_limit: number | null; billing_url: string | null; price_note: string; people: number; sites: number });
export const supportGrants = (p: Principal) => inTenant(p, async ({ db }) => { need(p, "admin.manage"); return (await db.query("select id, reason, expires_at, redeemed_by, redeemed_at, revoked_at from support_grants order by created_at desc limit 50")).rows as { id: string; reason: string; expires_at: Date; redeemed_by: string | null; redeemed_at: Date | null; revoked_at: Date | null }[]; });
export const auditTrail = (p: Principal, f: { text?: string }) => inTenant(p, async ({ db }) => {
  need(p, "admin.manage");
  return (await db.query("select a.id, a.action, a.target_type, a.target_id, a.detail, a.created_at, x.display_name as who from audit_events a left join people x on x.id = a.actor_id where $1 = '' or (a.action || ' ' || coalesce(x.display_name, 'System') || ' ' || a.detail::text) ilike '%' || $1 || '%' order by a.id desc limit 300", [f.text ?? ""])).rows as { id: string; action: string; target_type: string; target_id: string | null; detail: Record<string, unknown>; created_at: Date; who: string | null }[];
});

// ---------------------------------------------------------------- Platform console. Uses its own database role, which cannot read operational tables.
const platformAudit = (a: PlatformAdmin, what: string, org: string | null, detail: object = {}) => platformPool().query("insert into platform_audit (actor, action, organisation_id, detail) values ($1, $2, $3, $4)", [a.email, what, org, JSON.stringify(detail)]);
export type OrgRow = { id: string; slug: string; legal_name: string; status: string; plan: string; modules: string[]; seat_limit: number | null; site_limit: number | null; billing_url: string | null; price_note: string; created_at: Date };
export type SignupRow = { id: string; company: string; name: string; email: string; phone: string; officers: number; message: string; created_at: Date };
/** Where card payments and Direct Debits may be taken. Any other address is refused, so a slip cannot send customers to the wrong place. */
const payPlaces = ["buy.stripe.com", "billing.stripe.com", "invoice.stripe.com", "pay.gocardless.com"];
export const platformHome = async () => ({
  organisations: (await platformPool().query<OrgRow>("select id, slug, legal_name, status, plan, modules, seat_limit, site_limit, billing_url, price_note, created_at from organisations order by legal_name")).rows,
  requests: (await platformPool().query<SignupRow>("select id, company, name, email, phone, officers, message, created_at from signup_requests where status = 'new' order by created_at limit 100")).rows,
  jobs: (await platformPool().query("select distinct on (job) job, ok, detail, finished_at from job_runs order by job, id desc")).rows as { job: string; ok: boolean; detail: Record<string, unknown>; finished_at: Date }[],
  audit: (await platformPool().query("select a.id, a.actor, a.action, a.detail, a.created_at, coalesce(o.legal_name, a.detail ->> 'legalName') as legal_name from platform_audit a left join organisations o on o.id = a.organisation_id order by a.id desc limit 100")).rows as { id: string; actor: string; action: string; detail: Record<string, unknown>; created_at: Date; legal_name: string | null }[],
});
const recent = (a: PlatformAdmin) => needRecentSignIn(a);
export type DeletedOrg = { legalName: string; slug: string; rows: number; documentFiles: number; evidenceFiles: number; at: Date };
/** What was deleted, for the notice after deleting an organisation. Read from the platform audit, which outlives the organisation. */
export async function deletedOrganisation(id: string): Promise<DeletedOrg | null> {
  if (!z.uuid().safeParse(id).success) return null;
  const row = (await platformPool().query("select detail, created_at from platform_audit where action = 'organisation.deleted' and organisation_id = $1 order by id desc limit 1", [id])).rows[0];
  return row ? { ...(row.detail as Omit<DeletedOrg, "at">), at: row.created_at } : null;
}
const cap = z.union([z.literal("").transform(() => null), z.null(), z.coerce.number().int().min(1).max(100_000)]).default(null);
export const platformActions = {
  "org.create": { schema: z.object({ legalName: z.string().trim().min(3).max(160), slug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,40}$/, "Use lower-case letters, numbers and dashes"), adminName: z.string().trim().min(2).max(120), adminEmail: email, password: z.literal("").transform(() => undefined).or(z.string().max(1000)).optional(), /** Most guarding posts cannot be left empty, so this starts on. */ permanentPresence: z.boolean().default(true), /** The request this answers, if there was one. */ request: z.uuid().optional() }),
    run: async (a: PlatformAdmin, i: { request?: string; permanentPresence: boolean; legalName: string; slug: string; adminName: string; adminEmail: string; password?: string }) => {
      recent(a);
      // If an earlier try stopped part way, the organisation is there with nobody in it. The same code finishes it. Anyone at all in it means it is taken.
      const half = (await platformPool().query("select id from organisations where slug = $1", [i.slug])).rows[0] as { id: string } | undefined;
      if (half && (await withTenant(half.id, async (db) => (await db.query("select 1 from people limit 1")).rowCount))) throw new HttpError(409, "That organisation code is taken");
      const hash = i.password ? await prepareTemporary(i.password, [i.adminEmail, i.adminName, i.legalName]) : null;
      const id = half?.id ?? (await platformPool().query("insert into organisations (legal_name, slug, plan, seat_limit) values ($1, $2, 'trial', $3) returning id", [i.legalName, i.slug, planOf("trial")!.officers])).rows[0].id as string;
      if (half) await platformPool().query("update organisations set legal_name = $2 where id = $1", [id, i.legalName]);
      await withTenant(id, async (db) => {
        await db.query("update organisations set settings = settings || jsonb_build_object('permanentPresence', $2::boolean) where id = $1", [id, i.permanentPresence]);
        const person = (await db.query("insert into people (organisation_id, email, display_name, role) values ($1, $2, $3, 'administrator') returning id", [id, i.adminEmail, i.adminName])).rows[0].id;
        await db.query("insert into channels (organisation_id, name, kind, created_by) values ($1, 'Everyone', 'channel', $2), ($1, 'Announcements', 'announcement', $2)", [id, person]);
        if (hash) await setTemporaryPassword(db, id, person, hash);
        await queueInvite(db, id, i.adminEmail, i.adminName, i.legalName, i.slug, await invitation(db, id, person), Boolean(hash));
        await writeAudit(db, id, null, "organisation.created", { type: "organisation", id }, { by: "Vardren platform" });
      });
      if (i.request) await platformPool().query("update signup_requests set status = 'created', created_org = $2 where id = $1", [i.request, id]);
      await platformAudit(a, "organisation.created", id, { slug: i.slug });
      return { id };
    } },
  "org.update": { schema: z.object({ id: z.uuid(), status: z.enum(["active", "suspended"]), plan: z.enum(planIds), modules: z.array(z.enum(modules.map(([m]) => m) as [string, ...string[]])), seatLimit: cap, siteLimit: cap }),
    run: async (a: PlatformAdmin, i: { seatLimit: number | null; siteLimit: number | null; id: string; status: string; plan: string; modules: string[] }) => {
      recent(a);
      // An empty officer limit means the plan's own allowance.
      const seats = i.seatLimit ?? planOf(i.plan)?.officers ?? null;
      const done = await platformPool().query("update organisations set status = $2, plan = $3, modules = $4, seat_limit = $5, site_limit = $6 where id = $1", [i.id, i.status, i.plan, i.modules, seats, i.siteLimit]);
      if (!done.rowCount) throw notFoundError("That organisation");
      await platformAudit(a, "organisation.changed", i.id, i);
    } },
  "org.billing": { schema: z.object({ id: z.uuid(), url: z.string().trim().max(500).refine((v) => !v || (URL.canParse(v) && new URL(v).protocol === "https:" && payPlaces.includes(new URL(v).hostname)), "Use a payment link from Stripe or GoCardless").default(""), note: z.string().trim().max(200).default("") }),
    run: async (a: PlatformAdmin, i: { id: string; url: string; note: string }) => {
      recent(a);
      if (!(await platformPool().query("update organisations set billing_url = nullif($2, ''), price_note = $3 where id = $1", [i.id, i.url, i.note])).rowCount) throw notFoundError("That organisation");
      await platformAudit(a, "organisation.billing_changed", i.id, i);
    } },
  "org.delete": { schema: z.object({ id: z.uuid(), confirm: z.string().trim().toLowerCase().min(1, "Type the organisation code") }),
    /** Deletes everything the organisation holds. The database does the work in one transaction and refuses unless it is suspended and the code matches. */
    run: async (a: PlatformAdmin, i: { id: string; confirm: string }) => {
      recent(a);
      const r = await platformPool().query<{ r: { slug: string; legalName: string; rows: Record<string, number>; documentKeys: string[]; evidenceFiles: number } }>("select delete_organisation($1, $2) as r", [i.id, i.confirm])
        .catch((e: { code?: string }) => {
          if (e.code === "P0002") throw notFoundError("That organisation");
          if (e.code === "22023") throw new HttpError(400, "That is not this organisation's code, so nothing was deleted.");
          if (e.code === "55000") throw new HttpError(409, "Suspend the organisation first, then delete it.");
          throw e;
        });
      const d = r.rows[0].r, rows = Object.values(d.rows).reduce((n, x) => n + x, 0);
      // The record of the deletion is kept: the platform audit is never deleted.
      await platformAudit(a, "organisation.deleted", i.id, { slug: d.slug, legalName: d.legalName, rows, tables: Object.keys(d.rows).length, documentFiles: d.documentKeys.length, evidenceFiles: d.evidenceFiles });
      return { id: i.id };
    } },
  "signup.close": { schema: z.object({ id: z.uuid() }), run: async (a: PlatformAdmin, i: { id: string }) => { if (!(await platformPool().query("update signup_requests set status = 'closed' where id = $1 and status = 'new'", [i.id])).rowCount) throw notFoundError("That request"); await platformAudit(a, "signup.closed", null, i); } },
  ...platformPasswordActions,
  ...domainActions,
  "org.password": setTemporary,
  "org.mfa": removeAdminApp,
  "support.redeem": { schema: z.object({ code: z.string().trim().min(10).max(80) }), run: async (a: PlatformAdmin, i: { code: string }) => {
      recent(a);
      await limit(`support:${a.email}`, 5, 900, platformPool());
      const [slug, code] = i.code.split("/");
      const org = (await platformPool().query("select id from organisations where slug = $1", [slug ?? ""])).rows[0];
      const bad = new HttpError(404, "That code is wrong, used, revoked or out of date");
      if (!org || !code) throw bad;
      const id = await withTenant(org.id, async (db) => {
        const g = (await db.query("update support_grants set redeemed_by = $2, redeemed_at = now() where code_hash = $1 and redeemed_at is null and revoked_at is null and expires_at > now() returning id", [hashCode(code), a.email])).rows[0];
        if (g) await writeAudit(db, org.id, null, "support.access_started", { type: "support", id: g.id }, { by: a.email });
        return g?.id as string | undefined;
      });
      if (!id) throw bad;
      await platformAudit(a, "support.redeemed", org.id, { grant: id });
      return { href: `/platform/support/${org.id}/${id}` };
    } },
} as const;

/** Support sees how things are running, not what they say: references and states, no titles, text, names or files. Every look is in the company's own audit trail. */
export async function supportView(a: PlatformAdmin, org: string, grantId: string) {
  if (!z.uuid().safeParse(org).success || !z.uuid().safeParse(grantId).success) throw notFoundError("That support session");
  return withTenant(org, async (db) => {
    const g = (await db.query("select s.reason, s.expires_at, o.legal_name from support_grants s join organisations o on o.id = s.organisation_id where s.id = $1 and s.redeemed_by = $2 and s.revoked_at is null and s.expires_at > now()", [grantId, a.email])).rows[0];
    if (!g) throw notFoundError("That support session");
    await writeAudit(db, org, null, "support.viewed", { type: "support", id: grantId }, { by: a.email });
    const rows = async <T>(sql: string) => (await db.query(sql)).rows as T[];
    return { grant: g as { reason: string; expires_at: Date; legal_name: string },
      people: await rows<{ role: string; active: number; never: number }>("select role, count(*) filter (where active)::int as active, count(*) filter (where not exists (select 1 from logins l where l.person_id = people.id and l.last_sign_in_at is not null))::int as never from people group by role order by role"),
      records: await rows<{ reference: string; status: string; type: string; updated_at: Date }>("select reference, status, type, updated_at from records where sensitivity = 'standard' order by updated_at desc limit 40"),
      outbox: await rows<{ channel: string; status: string; n: number; last_error: string | null }>("select channel, status, count(*)::int as n, max(last_error) as last_error from outbox group by channel, status order by channel, status") };
  });
}
