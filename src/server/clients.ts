import "server-only";
import type { SentForm } from "@/domain/forms";
import { addDays, fromLondon } from "@/domain/time";
import { signOffForm } from "./forms";
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import type { PoolClient } from "pg";
import { cookies } from "next/headers";
import { z } from "zod";
import type { Letter } from "@/domain/letter";
import { action, inTenant, limit, writeAudit } from "./action";
import { appPool, withTenant } from "./db";
import { HttpError, notFoundError, refuse } from "./errors";
import { clientIncidents } from "./incidents";
import { clientInvoiceFile, clientInvoices } from "./invoices";
import { notify, peopleCovering } from "./notify";
import { sendOutbox } from "./outbox";
import { need, needRecentSignIn, type Principal } from "./principal";
import { siteReport } from "./reports";

/**
 * Clients sign in here and nowhere else. They are not people in Vardren's sense: they have no role, no staff session and no way to call an action.
 * They see the same counts and approved titles as a shared site report, for sites their company has a running contract for, and nothing else.
 */
export type ClientUser = { id: string; client_id: string; client: string; email: string; name: string; site_ids: string[]; see_invoices: boolean; status: string; requested_by: string; asked_by: string; decided_by: string | null; last_seen_at: Date | null; created_at: Date };
const contracted = (db: PoolClient, clientId: string) => db.query("select distinct s.id, s.name from items k join sites s on s.id = k.site_id join items c on c.id = $1 where k.kind = 'contract' and k.status = 'active' and (k.expires_on is null or k.expires_on >= current_date) and lower(k.data->>'client') = lower(c.title) and c.kind = 'client' and c.status = 'active' order by s.name", [clientId]).then((r) => r.rows as { id: string; name: string }[]);
export const clientAccess = (p: Principal) => inTenant(p, async ({ db }) => {
  need(p, "clients.manage", "clients");
  const users = (await db.query<ClientUser>("select u.*, c.title as client, a.display_name as asked_by from client_users u join items c on c.id = u.client_id join people a on a.id = u.requested_by order by u.status in ('requested') desc, u.status = 'active' desc, c.title, u.name limit 500")).rows;
  const clients = (await db.query("select id, title from items where kind = 'client' and status = 'active' order by title")).rows as { id: string; title: string }[], sites: Record<string, { id: string; name: string }[]> = {};
  for (const c of clients) sites[c.id] = (await contracted(db, c.id)).filter((s) => p.siteIds.includes(s.id));
  return { users, clients, sites, names: new Map((await db.query("select id, name from sites")).rows.map((s) => [s.id as string, s.name as string])) };
});
const ask = action(z.object({ clientId: z.uuid("Choose a client"), name: z.string().trim().min(2, "Enter their name").max(120), email: z.email("Enter their email address").transform((e) => e.toLowerCase()), siteIds: z.array(z.uuid()).min(1, "Choose at least one site"), seeInvoices: z.boolean().default(false) }), async ({ p, db, audit }, i) => {
  need(p, "clients.manage", "clients");
  const open = new Set((await contracted(db, i.clientId)).map((s) => s.id).filter((s) => p.siteIds.includes(s)));
  if (i.siteIds.some((s) => !open.has(s))) throw new HttpError(400, "They can only see sites that this client has a running contract for", { issues: [{ path: "siteIds", message: "Choose from this client’s own sites" }] });
  if ((await db.query("select 1 from people where email = $1 and active", [i.email])).rowCount) throw new HttpError(409, "That address belongs to someone who works here");
  if ((await db.query("select 1 from client_users where email = $1 and status in ('requested', 'active')", [i.email])).rowCount) throw new HttpError(409, "That address already has a client login, or one is waiting for a decision");
  const id = (await db.query("insert into client_users (organisation_id, client_id, email, name, site_ids, see_invoices, requested_by) values ($1, $2, $3, $4, $5, $6, $7) returning id", [p.organisationId, i.clientId, i.email, i.name, [...new Set(i.siteIds)], i.seeInvoices, p.id])).rows[0].id;
  await audit("client_login.requested", { type: "client_user", id }, { email: i.email, sites: i.siteIds.length, invoices: i.seeInvoices });
  await notify(db, p.organisationId, (await peopleCovering(db, null, ["administrator"])).filter((x) => x !== p.id), { title: "A client login needs a second person to agree", body: i.name, href: "/office/client-access" });
  return { id };
});
const decide = action(z.object({ id: z.uuid(), to: z.enum(["active", "refused", "stopped"]) }), async ({ p, db, audit }, { id, to }) => {
  need(p, "clients.manage", "clients");
  const u = (await db.query("select u.*, c.title as client from client_users u join items c on c.id = u.client_id where u.id = $1 for update of u", [id])).rows[0] as ClientUser | undefined;
  if (!u) throw notFoundError("That login");
  if (u.status !== (to === "stopped" ? "active" : "requested")) throw new HttpError(409, "That has already been decided");
  if (to === "active") {
    needRecentSignIn(p);
    // The same rule as every other way of showing something outside the company.
    if (u.requested_by === p.id) throw refuse("Someone else has to agree this");
    if (!u.site_ids.every((s) => p.siteIds.includes(s))) throw refuse("Someone who covers all of those sites has to agree this");
  }
  await db.query("update client_users set status = $2, decided_by = $3 where id = $1", [id, to, p.id]);
  if (to === "stopped") await db.query("delete from client_sessions where client_user_id = $1", [id]);
  if (to === "active") await db.query("insert into outbox (organisation_id, channel, payload) values ($1, 'email', $2)", [p.organisationId, JSON.stringify({ to: u.email, subject: `${p.organisationName} has set up your account`, kind: "Client account", guest: true, name: u.name, heading: "Your client account is ready", text: `${p.organisationName} has set up an account for you, so you can see how your sites are being looked after whenever you like.\n\nThere is no password. Each time you sign in, we email you a code.`, facts: [["Company", p.organisationName], ["Company code", p.organisationSlug], ["Your account", u.client], ["Your email", u.email]], action: "Sign in", link: `${process.env.PUBLIC_URL ?? ""}/client?org=${p.organisationSlug}`, warning: "This is for you alone. If you were not expecting it, check with the company before you sign in." } satisfies Letter & { to: string })]);
  await audit(`client_login.${to}`, { type: "client_user", id }, { email: u.email });
});
export const clientActions = { "client.ask": ask, "client.decide": decide };

// ---------------------------------------------------------------- The client's side
const live = process.env.NODE_ENV === "production", cookieName = live ? "__Host-vardren_client" : "vardren_client", hours = 8;
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const orgFor = async (slug: string) => { const o = (await appPool().query("select id, status from organisation_for_slug($1)", [slug.trim().toLowerCase()])).rows[0]; return o?.status === "active" ? (o.id as string) : null; };
const userBy = async (db: PoolClient, email: string) => (await db.query("select u.id from client_users u join organisations o on o.id = u.organisation_id where u.email = $1 and u.status = 'active' and 'clients' = any(o.modules)", [email.trim().toLowerCase()])).rows[0] as { id: string } | undefined;
export const signInInput = z.object({ org: z.string().trim().min(1, "Enter the company code").max(50), email: z.email("Enter your email address") });
/** Says the same, and takes about as long, whether or not there is such a login. */
export async function sendClientCode(slug: string, email: string, ip: string): Promise<void> {
  await limit(`client:${ip}`, 20, 900);
  const org = await orgFor(slug);
  const [sent] = await Promise.all([org && withTenant(org, async (db) => {
    const u = await userBy(db, email);
    if (!u || (await db.query("select count(*)::int as n from client_codes where client_user_id = $1 and created_at > now() - interval '15 minutes'", [u.id])).rows[0].n >= 3) return false;
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    await db.query("insert into client_codes (organisation_id, client_user_id, code_hash, expires_at) values ($1, $2, $3, now() + interval '10 minutes')", [org, u.id, hash(u.id + code)]);
    await db.query("insert into outbox (organisation_id, channel, payload) values ($1, 'email', $2)", [org, JSON.stringify({ to: email.trim().toLowerCase(), subject: `Your sign-in code is ${code}`, kind: "Client account", guest: true, heading: "Your sign-in code", text: "Enter this code to sign in. It works once, for 10 minutes.", code, link: "", warning: "Do not share this code with anyone. If you did not ask for it, ignore this email.", once: true } satisfies Letter & { to: string; once: true })]);
    return true;
  }).catch((error) => { console.error("a client code was not made:", (error as Error).message); return false; }), new Promise((r) => setTimeout(r, 700))]);
  if (sent && org) void sendOutbox(org).catch((error) => console.error("a client code will be sent by the next job", (error as Error).message));
}
export async function openClient(slug: string, email: string, code: string, ip: string): Promise<void> {
  await limit(`client-open:${ip}`, 30, 900);
  const org = await orgFor(slug), wrong = new HttpError(401, "That code is not right, or it has run out. Check it, or ask for another.");
  if (!org) throw wrong;
  // The try is counted in its own transaction, so a wrong guess still counts.
  // Every code still live counts: an earlier email is still good until it runs out, and a wrong guess counts against each of them.
  const codes = await withTenant(org, async (db) => { const u = await userBy(db, email); return u ? (await db.query("update client_codes set attempts = attempts + 1 where client_user_id = $1 and used_at is null and expires_at > now() and attempts < 5 returning id, code_hash, client_user_id", [u.id])).rows : []; });
  const guess = hash((codes[0]?.client_user_id ?? "") + code);
  const c = codes.find((row) => timingSafeEqual(Buffer.from(row.code_hash), Buffer.from(guess)));
  if (!c) throw wrong;
  const secret = randomBytes(32).toString("base64url");
  const good = await withTenant(org, async (db) => {
    if (!(await db.query("update client_codes set used_at = now() where id = $1 and used_at is null", [c.id])).rowCount) return false;
    await db.query("update client_codes set used_at = now() where client_user_id = $1 and used_at is null", [c.client_user_id]);
    await db.query("delete from client_sessions where expires_at < now()");
    await db.query("insert into client_sessions (token_hash, organisation_id, client_user_id, expires_at) values ($1, $2, $3, now() + make_interval(hours => $4))", [hash(secret), org, c.client_user_id, hours]);
    await db.query("update client_users set last_seen_at = now() where id = $1", [c.client_user_id]);
    await writeAudit(db, org, null, "client_login.signed_in", { type: "client_user", id: c.client_user_id });
    return true;
  });
  if (!good) throw wrong;
  (await cookies()).set(cookieName, `${org}.${secret}`, { httpOnly: true, sameSite: "lax", secure: live, path: "/", maxAge: hours * 3600 });
}
export type ClientSession = { org: string; modules: string[]; organisationName: string; settings: Record<string, unknown>; slug: string; userId: string; name: string; client: string; clientId: string; seeInvoices: boolean; sites: { id: string; name: string }[] };
/** Everything is looked up again on each page, so ending a contract or a login shuts the door at once. */
export async function withClient<T>(work: (db: PoolClient, c: ClientSession) => Promise<T>): Promise<T | null> {
  const [org, secret] = ((await cookies()).get(cookieName)?.value ?? "").split(".");
  if (!secret || !z.uuid().safeParse(org).success) return null;
  return withTenant(org, async (db) => {
    const u = (await db.query("select u.*, c.title as client, o.legal_name, o.slug, o.settings, o.modules from client_sessions s join client_users u on u.id = s.client_user_id join items c on c.id = u.client_id join organisations o on o.id = u.organisation_id where s.token_hash = $1 and s.expires_at > now() and u.status = 'active' and c.status = 'active' and o.status = 'active' and 'clients' = any(o.modules)", [hash(secret)])).rows[0];
    if (!u) return null;
    return work(db, { org, modules: u.modules, organisationName: u.legal_name, slug: u.slug, settings: u.settings, userId: u.id, name: u.name, client: u.client, clientId: u.client_id, seeInvoices: u.see_invoices, sites: (await contracted(db, u.client_id)).filter((s) => u.site_ids.includes(s.id)) });
  });
}
export const clientHome = (q: { site?: string; from: string; to: string }) => withClient(async (db, c) => {
  const site = c.sites.find((s) => s.id === q.site) ?? c.sites[0], report = site ? await siteReport(db, site.id, q.from, q.to) : null;
  if (site) await writeAudit(db, c.org, null, "client_login.viewed", { type: "site", id: site.id }, { login: c.userId, from: q.from, to: q.to });
  return { c, site, report, proof: site ? await clientProof(db, c, site.id, q.from, q.to) : null, incidents: site ? await clientIncidents(db, site.id, q.from, q.to) : [], invoices: c.seeInvoices ? await clientInvoices(db, c.clientId) : null, staff: site && c.settings.clientSeesCompliance === true ? await clientStaff(db, site.id, q.from, q.to) : null };
});
export type ClientProof = {
  contracted: number; delivered: number; patrols: { done: number; missed: number; recentMissed: { start: Date; end: Date; round: string }[] };
  log: { id: string; when: Date; title: string; body: string }[] | null;
  forms: { id: string; reference: string; when: Date; form: SentForm }[];
};
/**
 * What the client is paying for, delivered: hours worked against their contract, patrols done against the rounds set, the site log if
 * the company shares it, and the forms the company shares, which the client can sign off.
 */
async function clientProof(db: PoolClient, c: ClientSession, siteId: string, from: string, to: string): Promise<ClientProof> {
  const a = fromLondon(from, "00:00"), b = fromLondon(addDays(to, 1), "00:00");
  const contracts = (await db.query("select k.data, to_char(k.expires_on, 'YYYY-MM-DD') as ends from items k join items c on c.id = $2 where k.kind = 'contract' and k.status = 'active' and k.site_id = $1 and lower(k.data->>'client') = lower(c.title)", [siteId, c.clientId])).rows as { data: Record<string, unknown>; ends: string | null }[];
  let contracted = 0;
  for (const k of contracts) { const first = String(k.data.startsOn ?? from) > from ? String(k.data.startsOn) : from, last = k.ends && k.ends < to ? k.ends : to, days = Math.max(0, (Date.parse(last) - Date.parse(first)) / 86_400_000 + 1); contracted += Math.round((Number(k.data.weeklyHours ?? 0) * days * 60) / 7); }
  const delivered = (await db.query("select coalesce(sum(worked_minutes), 0)::int as n from shifts where site_id = $1 and status in ('finished', 'approved', 'paid') and starts_at >= $2 and starts_at < $3", [siteId, a, b])).rows[0].n as number;
  const w = (await db.query("select count(*) filter (where status = 'done')::int as done, count(*) filter (where status = 'missed')::int as missed from patrol_windows where site_id = $1 and starts_at >= $2 and starts_at < $3", [siteId, a, b])).rows[0];
  const recentMissed = (await db.query("select w.starts_at as start, w.ends_at as end, i.title as round from patrol_windows w join items i on i.id = w.round_id where w.site_id = $1 and w.status = 'missed' and w.starts_at >= $2 and w.starts_at < $3 order by w.starts_at desc limit 10", [siteId, a, b])).rows;
  const log = c.settings.clientSeesLog === true ? (await db.query("select id, occurred_at as when, title, left(body, 600) as body from records where site_id = $1 and type = 'occurrence' and sensitivity = 'standard' and status not in ('draft', 'rejected') and occurred_at >= $2 and occurred_at < $3 order by occurred_at desc limit 100", [siteId, a, b])).rows : null;
  const forms = (await db.query("select r.id, r.reference, r.occurred_at as when, r.data->'form' as form from records r join form_templates t on t.id::text = r.data->'form'->>'templateId' where r.site_id = $1 and r.type = 'form_submission' and t.client_visible and r.status not in ('draft', 'rejected') and r.occurred_at >= $2 and r.occurred_at < $3 order by r.occurred_at desc limit 100", [siteId, a, b])).rows;
  return { contracted, delivered, patrols: { done: w.done, missed: w.missed, recentMissed }, log, forms };
}
/** The client signs off a shared form: they have seen it. It is recorded with their name, and only once. */
export const clientSignOff = (id: string, note: string) => withClient(async (db, c) => {
  const r = (await db.query("select r.site_id from records r join form_templates t on t.id::text = r.data->'form'->>'templateId' where r.id = $1 and r.type = 'form_submission' and t.client_visible", [id])).rows[0];
  if (!r || !c.sites.some((s) => s.id === r.site_id)) throw notFoundError("That form");
  await signOffForm(db, id, `${c.name}, ${c.client}`, note);
  await writeAudit(db, c.org, null, "form.signed_off", { type: "record", id }, { login: c.userId });
  return true;
});
export const clientFile = (id: string) => withClient(async (db, c) => { if (!c.seeInvoices) throw notFoundError("That invoice"); const f = await clientInvoiceFile(db, c.clientId, id, c); await writeAudit(db, c.org, null, "invoice.downloaded", { type: "invoice", id }, { login: c.userId }); return f; });
export async function closeClient(): Promise<void> {
  const [org, secret] = ((await cookies()).get(cookieName)?.value ?? "").split(".");
  if (secret && z.uuid().safeParse(org).success) await withTenant(org, (db) => db.query("delete from client_sessions where token_hash = $1", [hash(secret)]));
  (await cookies()).set(cookieName, "", { httpOnly: true, sameSite: "lax", secure: live, path: "/", maxAge: 0 });
}

/**
 * Compliance evidence for the client, if the company shares it: everyone who worked at the site in the period or is booked in the next
 * fortnight, with their licence, screening and induction in a word each. Names are shortened; no documents, dates of birth or addresses.
 */
export type ClientStaff = { name: string; licence: string; licenceTo: string | null; screening: string; induction: string }[];
async function clientStaff(db: PoolClient, siteId: string, from: string, to: string): Promise<ClientStaff> {
  const rows = (await db.query(`select x.first_name, x.last_name, x.display_name,
      (select i.title from items i where i.person_id = x.id and i.kind = 'licence' and i.title like 'SIA %' and i.status = 'valid' and (i.expires_on is null or i.expires_on >= current_date) order by i.expires_on desc nulls first limit 1) as licence,
      (select to_char(max(i.expires_on), 'YYYY-MM-DD') from items i where i.person_id = x.id and i.kind = 'licence' and i.title like 'SIA %' and i.status = 'valid') as licence_to,
      (select case when bool_or(i.status = 'cleared') then 'Cleared' when bool_or(i.status = 'limited') then 'Cleared' when bool_or(i.status = 'conditional' and (i.expires_on is null or i.expires_on >= current_date)) then 'Conditional, checks finishing' else 'Not cleared' end from items i where i.person_id = x.id and i.kind = 'screening') as screening,
      (select case when count(*) > 0 then 'Done' end from items i where i.person_id = x.id and i.kind = 'induction' and i.site_id = $1 and i.status = 'valid') as induction
    from people x where x.id in (select person_id from shifts where site_id = $1 and person_id is not null and status not in ('cancelled', 'draft') and ((starts_at >= $2 and starts_at < $3) or (starts_at between now() and now() + interval '14 days')))
    order by x.display_name limit 200`, [siteId, fromLondon(from, "00:00"), fromLondon(addDays(to, 1), "00:00")])).rows;
  return rows.map((r) => ({ name: `${r.first_name || String(r.display_name).split(" ")[0]} ${(r.last_name || String(r.display_name).split(" ").slice(-1)[0]).charAt(0)}.`, licence: r.licence ? String(r.licence).replace(/^SIA /, "") : "None on file", licenceTo: r.licence ? r.licence_to : null, screening: r.screening ?? "Not cleared", induction: r.induction ?? "Not recorded" }));
}
