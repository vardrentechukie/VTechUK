import "server-only";
import { createHash, randomInt } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { modules, personalGrants, roles, type Role } from "@/domain/access";
import { action, inTenant, limit, writeAudit } from "./action";
import { platformPool, withTenant } from "./db";
import { HttpError, notFoundError, refuse } from "./errors";
import { createAccount, createTenant, setAccountDisabled } from "./identity";
import { need, needRecentSignIn, type PlatformAdmin, type Principal } from "./principal";

export type PersonRow = { id: string; display_name: string; email: string; job_title: string; role: Role; capabilities: string[]; site_ids: string[]; opted_out_on: string | null; active: boolean; joined: boolean };
export const listPeople = (p: Principal) => inTenant(p, async ({ db }) => {
  if (p.role === "officer") throw refuse();
  return (await db.query<PersonRow>("select id, display_name, email, job_title, role, capabilities, site_ids, to_char(opted_out_on, 'YYYY-MM-DD') as opted_out_on, active, identity_subject is not null as joined from people where $1 or id = $2 or site_ids && $3::uuid[] order by active desc, display_name", [p.role === "administrator", p.id, p.siteIds])).rows;
});
export const allSites = (p: Principal) => inTenant(p, async ({ db }) => (await db.query("select id, name, address, active, licence_type, induction_required from sites order by active desc, name")).rows as { id: string; name: string; address: string; active: boolean; licence_type: string; induction_required: boolean }[]);

const email = z.email("Enter a work email").transform((e) => e.toLowerCase());
const personInput = { displayName: z.string().trim().min(2).max(120), jobTitle: z.string().trim().max(100).default(""), role: z.enum(roles), capabilities: z.array(z.enum(personalGrants.map(([c]) => c) as [string, ...string[]])).default([]), siteIds: z.array(z.uuid()).default([]), optedOutOn: z.iso.date().nullish().or(z.literal("").transform(() => null)) };
async function queueInvite(db: PoolClient, org: string, to: string, name: string, slug: string, link: string) {
  await db.query("insert into outbox (organisation_id, channel, payload) values ($1, 'email', $2)", [org, JSON.stringify({ to, subject: `You have been added to Vardren by ${name}`, text: `Your organisation code is ${slug}. You need it each time you sign in.\n\nChoose your password with the link below. It works once and runs out quickly. If it has, go to ${process.env.PUBLIC_URL ?? ""}/login and choose "I have forgotten my password".`, link })]);
}
const invite = action(z.object({ email, ...personInput }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage");
  if (i.role === "administrator") needRecentSignIn(p);
  if ((await db.query("select 1 from people where email = $1", [i.email])).rowCount) throw new HttpError(409, "Someone with that email is already here");
  const slots = (await db.query("select count(*)::int as n from sites where id = any($1::uuid[])", [i.siteIds])).rows[0].n;
  if (slots !== new Set(i.siteIds).size) throw new HttpError(400, "Choose sites from the list");
  const { rows } = await db.query("insert into people (organisation_id, email, display_name, job_title, role, capabilities, site_ids, opted_out_on) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id", [p.organisationId, i.email, i.displayName, i.jobTitle, i.role, i.capabilities, i.siteIds, i.optedOutOn ?? null]);
  const account = await createAccount(p.tenantId, i.email, i.displayName);
  if (account.subject) await db.query("update people set identity_subject = $2 where id = $1", [rows[0].id, account.subject]);
  await queueInvite(db, p.organisationId, i.email, p.organisationName, p.organisationSlug, account.link);
  await audit("person.invited", { type: "person", id: rows[0].id }, { role: i.role });
  return { id: rows[0].id };
});
const update = action(z.object({ id: z.uuid(), ...personInput, active: z.boolean() }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage");
  needRecentSignIn(p);
  const before = (await db.query("select * from people where id = $1 for update", [i.id])).rows[0];
  if (!before) throw notFoundError("That person");
  if (i.id === p.id && (!i.active || i.role !== "administrator")) throw new HttpError(409, "You cannot remove your own administrator access. Ask another administrator.");
  await db.query("update people set display_name = $2, job_title = $3, role = $4, capabilities = $5, site_ids = $6, active = $7, opted_out_on = $8 where id = $1", [i.id, i.displayName, i.jobTitle, i.role, i.capabilities, i.siteIds, i.active, i.optedOutOn ?? null]);
  if (!i.active) await db.query("delete from push_subscriptions where person_id = $1", [i.id]);
  if (before.active !== i.active && before.identity_subject) await setAccountDisabled(p.tenantId, before.identity_subject, !i.active);
  await audit("person.changed", { type: "person", id: i.id }, { before: { role: before.role, capabilities: before.capabilities, sites: before.site_ids, active: before.active }, after: { role: i.role, capabilities: i.capabilities, sites: i.siteIds, active: i.active } });
});
const site = action(z.object({ id: z.uuid().optional(), name: z.string().trim().min(2).max(120), address: z.string().trim().max(300).default(""), active: z.boolean().default(true), licenceType: z.string().max(80).default(""), inductionRequired: z.boolean().default(false) }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage");
  const { rows } = i.id ? await db.query("update sites set name = $2, address = $3, active = $4, licence_type = $5, induction_required = $6 where id = $1 returning id", [i.id, i.name, i.address, i.active, i.licenceType, i.inductionRequired])
    : await db.query("insert into sites (organisation_id, name, address, licence_type, induction_required) values ($1, $2, $3, $4, $5) returning id", [p.organisationId, i.name, i.address, i.licenceType, i.inductionRequired]);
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
const settings = action(z.object({ controlPhone: z.string().trim().regex(/^[+0-9 ()-]{0,24}$/, "Enter a phone number"), escalateMinutes: z.coerce.number().int().min(1).max(60).default(10), assistMinutes: z.coerce.number().int().min(1).max(15).default(2), permanentPresence: z.boolean().default(false) }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage");
  await db.query("update organisations set settings = settings || $2 where id = $1", [p.organisationId, JSON.stringify(i)]);
  await audit("organisation.settings_changed", { type: "organisation", id: p.organisationId }, i);
});
export const adminActions = { "org.settings": settings, "person.invite": invite, "person.update": update, "site.save": site, "support.grant": grant, "support.revoke": revoke };

export const supportGrants = (p: Principal) => inTenant(p, async ({ db }) => { need(p, "admin.manage"); return (await db.query("select id, reason, expires_at, redeemed_by, redeemed_at, revoked_at from support_grants order by created_at desc limit 50")).rows as { id: string; reason: string; expires_at: Date; redeemed_by: string | null; redeemed_at: Date | null; revoked_at: Date | null }[]; });
export const auditTrail = (p: Principal, f: { text?: string }) => inTenant(p, async ({ db }) => {
  need(p, "admin.manage");
  return (await db.query("select a.id, a.action, a.target_type, a.target_id, a.detail, a.created_at, x.display_name as who from audit_events a left join people x on x.id = a.actor_id where $1 = '' or (a.action || ' ' || coalesce(x.display_name, 'System') || ' ' || a.detail::text) ilike '%' || $1 || '%' order by a.id desc limit 300", [f.text ?? ""])).rows as { id: string; action: string; target_type: string; target_id: string | null; detail: Record<string, unknown>; created_at: Date; who: string | null }[];
});

// ---------------------------------------------------------------- Platform console. Uses its own database role, which cannot read operational tables.
const platformAudit = (a: PlatformAdmin, what: string, org: string | null, detail: object = {}) => platformPool().query("insert into platform_audit (actor, action, organisation_id, detail) values ($1, $2, $3, $4)", [a.email, what, org, JSON.stringify(detail)]);
export type OrgRow = { id: string; slug: string; legal_name: string; status: string; plan: string; modules: string[]; created_at: Date };
export const platformHome = async () => ({
  organisations: (await platformPool().query<OrgRow>("select id, slug, legal_name, status, plan, modules, created_at from organisations order by legal_name")).rows,
  jobs: (await platformPool().query("select distinct on (job) job, ok, detail, finished_at from job_runs order by job, id desc")).rows as { job: string; ok: boolean; detail: Record<string, unknown>; finished_at: Date }[],
  audit: (await platformPool().query("select a.id, a.actor, a.action, a.detail, a.created_at, o.legal_name from platform_audit a left join organisations o on o.id = a.organisation_id order by a.id desc limit 100")).rows as { id: string; actor: string; action: string; detail: Record<string, unknown>; created_at: Date; legal_name: string | null }[],
});
const recent = (a: PlatformAdmin) => needRecentSignIn(a);
export const platformActions = {
  "org.create": { schema: z.object({ legalName: z.string().trim().min(3).max(160), slug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,40}$/, "Use lower-case letters, numbers and dashes"), adminName: z.string().trim().min(2).max(120), adminEmail: email }),
    run: async (a: PlatformAdmin, i: { legalName: string; slug: string; adminName: string; adminEmail: string }) => {
      recent(a);
      if ((await platformPool().query("select 1 from organisations where slug = $1", [i.slug])).rowCount) throw new HttpError(409, "That organisation code is taken");
      const tenant = await createTenant(i.legalName);
      const id = (await platformPool().query("insert into organisations (legal_name, slug, identity_tenant_id) values ($1, $2, $3) returning id", [i.legalName, i.slug, tenant])).rows[0].id as string;
      const account = await createAccount(tenant, i.adminEmail, i.adminName);
      await withTenant(id, async (db) => {
        const person = (await db.query("insert into people (organisation_id, email, display_name, role, identity_subject) values ($1, $2, $3, 'administrator', $4) returning id", [id, i.adminEmail, i.adminName, account.subject])).rows[0].id;
        await db.query("insert into channels (organisation_id, name, kind, created_by) values ($1, 'Everyone', 'channel', $2), ($1, 'Announcements', 'announcement', $2)", [id, person]);
        await queueInvite(db, id, i.adminEmail, i.legalName, i.slug, account.link);
        await writeAudit(db, id, null, "organisation.created", { type: "organisation", id }, { by: "Vardren platform" });
      });
      await platformAudit(a, "organisation.created", id, { slug: i.slug });
      return { id };
    } },
  "org.update": { schema: z.object({ id: z.uuid(), status: z.enum(["active", "suspended"]), plan: z.enum(["trial", "standard", "enterprise"]), modules: z.array(z.enum(modules.map(([m]) => m) as [string, ...string[]])) }),
    run: async (a: PlatformAdmin, i: { id: string; status: string; plan: string; modules: string[] }) => {
      recent(a);
      const done = await platformPool().query("update organisations set status = $2, plan = $3, modules = $4 where id = $1", [i.id, i.status, i.plan, i.modules]);
      if (!done.rowCount) throw notFoundError("That organisation");
      await platformAudit(a, "organisation.changed", i.id, i);
    } },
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
      people: await rows<{ role: string; active: number; never: number }>("select role, count(*) filter (where active)::int as active, count(*) filter (where identity_subject is null)::int as never from people group by role order by role"),
      records: await rows<{ reference: string; status: string; type: string; updated_at: Date }>("select reference, status, type, updated_at from records where sensitivity = 'standard' order by updated_at desc limit 40"),
      outbox: await rows<{ channel: string; status: string; n: number; last_error: string | null }>("select channel, status, count(*)::int as n, max(last_error) as last_error from outbox group by channel, status order by channel, status") };
  });
}
