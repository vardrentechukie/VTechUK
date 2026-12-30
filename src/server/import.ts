import "server-only";
import { z } from "zod";
import { maxStaffRows, readStaff, type ReadRow } from "@/domain/staff-import";
import { action, inTenant, limit, newReference } from "./action";
import { queueInvite, seatsLeft } from "./admin";
import { HttpError } from "./errors";
import { invitation } from "./identity";
import { need, needRecentSignIn, type Principal } from "./principal";
import { saveVersion } from "./registers";

export type ImportCheck = { people: (ReadRow & { here: boolean; newSites: string[] })[]; problem: string | null; ignored: string[]; newSites: string[]; seats: number | null };
async function look(p: Principal, db: Parameters<typeof seatsLeft>[0], text: string): Promise<ImportCheck & { siteIds: Map<string, string> }> {
  const read = readStaff(text), here = new Set((await db.query("select email from people")).rows.map((r) => String(r.email).toLowerCase()));
  const siteIds = new Map((await db.query("select id, name from sites where active")).rows.map((s) => [String(s.name).toLowerCase(), s.id as string])), numbers = new Set((await db.query("select regexp_replace(data->>'number', '[^0-9]', '', 'g') as n from items where kind = 'licence' and status <> 'withdrawn'")).rows.map((r) => r.n as string));
  const people = read.rows.map((r) => ({ ...r, problems: [...r.problems, ...(r.row.licenceNumber && !here.has(r.row.email) && numbers.has(r.row.licenceNumber) ? ["That licence number is already held by someone here"] : []), ...(r.row.sites.some((s) => s.length < 2 || s.length > 120) ? ["A site name is too short or too long"] : [])], here: here.has(r.row.email), newSites: r.row.sites.filter((s) => !siteIds.has(s.toLowerCase())) }));
  return { people, problem: read.problem, ignored: read.ignored, newSites: [...new Map(people.filter((x) => !x.here).flatMap((x) => x.newSites).map((s) => [s.toLowerCase(), s])).values()], seats: await seatsLeft(db, p, "seat"), siteIds };
}
const text = z.string().max(400_000, "That file is too big");
/** Reads the spreadsheet and says what would happen. Saves nothing. */
const check = action(z.object({ text }), async ({ p, db }, i) => { need(p, "admin.manage"); const { siteIds: _, ...out } = await look(p, db, i.text); return out; });
/** Adds everyone, or no one. People already here are left as they are, so sending the same file twice adds nobody twice. */
const run = action(z.object({ text, makeSites: z.boolean().default(false), invite: z.boolean().default(true) }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage");
  needRecentSignIn(p);
  await db.query("select pg_advisory_xact_lock(hashtext($1))", [`import:${p.organisationId}`]);
  const found = await look(p, db, i.text);
  if (found.problem) throw new HttpError(400, found.problem);
  const wrong = found.people.filter((x) => !x.here && x.problems.length), add = found.people.filter((x) => !x.here);
  if (wrong.length) throw new HttpError(400, `Line ${wrong[0].line}: ${wrong[0].problems[0]}. Nobody was added.`);
  if (found.newSites.length && !i.makeSites) throw new HttpError(400, `There is no site called ${found.newSites[0]}. Add it first, or choose to add the missing sites.`);
  const officers = add.filter((x) => x.row.role === "officer").length;
  if (found.seats !== null && officers > found.seats) throw new HttpError(409, `That is ${officers} ${officers === 1 ? "officer" : "officers"}, and your plan has room for ${found.seats}. Nobody was added. Contact Vardren to move to a bigger plan.`);
  const room = found.newSites.length ? await seatsLeft(db, p, "site") : null;
  if (room !== null && found.newSites.length > room) throw new HttpError(409, `That needs ${found.newSites.length} more sites, and your plan has room for ${room}. Nobody was added.`);
  for (const name of found.newSites) { const id = (await db.query("insert into sites (organisation_id, name) values ($1, $2) returning id", [p.organisationId, name])).rows[0].id; found.siteIds.set(name.toLowerCase(), id); await audit("site.created", { type: "site", id }, { name, by: "staff import" }); }
  let licences = 0;
  for (const { row: r } of add) {
    const id = (await db.query("insert into people (organisation_id, email, display_name, job_title, role, site_ids, employee_no, team, starts_on) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id", [p.organisationId, r.email, r.displayName, r.jobTitle, r.role, r.sites.map((s) => found.siteIds.get(s.toLowerCase())), r.employeeNo, r.team, r.startsOn])).rows[0].id;
    if (r.licenceNumber) {
      const data = { licenceType: r.licenceType, number: r.licenceNumber }, item = (await db.query("insert into items (organisation_id, kind, reference, title, data, status, person_id, expires_on, created_by) values ($1, 'licence', $2, $3, $4, 'unchecked', $5, $6, $7) returning id", [p.organisationId, await newReference(db, "items", "LIC"), r.licenceType, JSON.stringify(data), id, r.licenceExpires, p.id])).rows[0].id;
      await saveVersion(db, item, p.id, "Brought in from a spreadsheet"); licences += 1;
    }
    if (i.invite) await queueInvite(db, p.organisationId, r.email, r.displayName, p.organisationName, p.organisationSlug, await invitation(db, p.organisationId, id));
    await audit("person.imported", { type: "person", id }, { role: r.role, invited: i.invite });
  }
  await audit("people.imported", undefined, { added: add.length, alreadyHere: found.people.length - add.length, licences, sites: found.newSites.length });
  return { added: add.length, skipped: found.people.length - add.length, licences, sites: found.newSites.length };
});
/** Everyone who has an account and has never signed in. For after an import, or when invitations have run out. */
const waiting = action(z.object({}), async ({ p, db, audit }) => {
  need(p, "admin.manage");
  const rows = (await db.query("select x.id, x.email, x.display_name from people x where x.active and x.id <> $1 and not exists (select 1 from logins l where l.person_id = x.id and (l.last_sign_in_at is not null or l.password_hash is not null)) order by x.created_at limit $2", [p.id, maxStaffRows])).rows;
  if (!rows.length) throw new HttpError(409, "Everyone has already joined");
  await limit(`invite-all:${p.organisationId}`, 3, 86_400);
  for (const x of rows) await queueInvite(db, p.organisationId, x.email, x.display_name, p.organisationName, p.organisationSlug, await invitation(db, p.organisationId, x.id));
  await audit("person.invited_again", undefined, { people: rows.length });
  return { sent: rows.length };
});
export const importActions = { "people.check": check, "people.import": run, "people.invite_waiting": waiting };

export type SetupStep = { id: string; title: string; why: string; href: string; done: boolean; optional?: boolean };
/** The first things a new company does, worked out from what is really there. Nothing here is ticked by hand. */
export const setupSteps = (p: Principal) => inTenant(p, async ({ db }): Promise<SetupStep[]> => {
  need(p, "admin.manage");
  const r = (await db.query(`select (select count(*)::int from sites where active) as sites, (select count(*)::int from people where active) as people, (select count(*)::int from people where active and role = 'administrator') as admins,
    exists (select 1 from items where kind = 'licence' and status = 'valid') as licences, exists (select 1 from items where kind = 'licence') as any_licence, exists (select 1 from shifts where status <> 'draft') as shifts, exists (select 1 from records where type = 'incident') as incident,
    exists (select 1 from items where kind = 'checkpoint' and status = 'active') as checkpoints, exists (select 1 from items where kind = 'contract' and status = 'active') as contracts, exists (select 1 from pay_rates where active) as rates`)).rows[0];
  const all: (SetupStep | false)[] = [
    { id: "phone", title: "Set your control room number", why: "Officers see it when they need help or lose signal.", href: "/office/settings", done: Boolean(p.settings.controlPhone) },
    { id: "sites", title: "Add your sites", why: "Shifts, reports and patrols all belong to a site.", href: "/office/settings#sites", done: r.sites > 0 },
    { id: "people", title: "Bring in your people", why: "Paste a spreadsheet, or invite them one at a time.", href: "/office/people/import", done: r.people > 2 },
    { id: "admin", title: "Add a second administrator", why: "Some decisions need two people, and you need someone who can help if you are locked out.", href: "/office/people/new", done: r.admins > 1 },
    p.has("compliance") && { id: "licences", title: r.any_licence ? "Check your SIA licences" : "Add and check SIA licences", why: "The rota will not let someone work without a licence that has been checked.", href: r.any_licence ? "/office/licences" : "/office/registers/licence", done: r.licences },
    { id: "rota", title: "Build your first rota", why: "Pick a pattern, choose the people, and see any problems before you save.", href: "/office/shifts/build?make=pattern", done: r.shifts },
    { id: "incident", title: "Log a practice incident", why: "See what your officers see, from the first tap to your approval.", href: "/office/records/new?type=incident", done: r.incident },
    { id: "patrol", title: "Set up patrol checkpoints", why: "Print a code for each one, or write it to a tag.", href: "/office/registers/checkpoint", done: r.checkpoints, optional: true },
    p.has("clients") && { id: "contract", title: "Add a client and their contract", why: "This is what invoices and delivery reports are worked out from.", href: "/office/registers/client", done: r.contracts, optional: true },
    p.has("payroll") && { id: "rates", title: "Add a pay rate", why: "Pay is worked out from approved hours.", href: "/office/payroll", done: r.rates, optional: true },
  ];
  return all.filter((s): s is SetupStep => Boolean(s));
});
export const setupHidden = (p: Principal) => p.settings.setupHidden === true;
const hide = action(z.object({ hidden: z.boolean() }), async ({ p, db, audit }, { hidden }) => { need(p, "admin.manage"); await db.query("update organisations set settings = settings || jsonb_build_object('setupHidden', $2::boolean) where id = $1", [p.organisationId, hidden]); await audit("setup.hidden", undefined, { hidden }); });
export const setupActions = { "setup.hide": hide };
