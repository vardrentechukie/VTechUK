import "server-only";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import type { PoolClient } from "pg";
import { z } from "zod";
import { action, writeAudit } from "./action";
import { appPool, platformPool, withTenant } from "./db";
import { HttpError, notFoundError } from "./errors";
import { passwordChangedAt, setPassword, signedInBefore, type SessionClaims } from "./identity";
import { needRecentSignIn, sessionCookie, type PlatformAdmin } from "./principal";

/** How long a password chosen by someone else works for. */
export const temporaryHours = 24;
export const newPassword = z.string().min(12, "Use at least 12 characters").max(128, "Use 128 characters or fewer").refine((x) => x === x.trim(), "Take out the space at the start or end").refine((x) => new Set(x).size > 4, "Use a less repetitive password");

const scramble = (password: string, salt: string) => scryptSync(password.normalize("NFKC"), salt, 32);
const hashOf = (password: string) => { const salt = randomBytes(16).toString("hex"); return `${salt}:${scramble(password, salt).toString("hex")}`; };
const matches = (password: string, stored: string) => { const [salt, hash] = stored.split(":"); return timingSafeEqual(scramble(password, salt), Buffer.from(hash, "hex")); };

/** Starts the clock. The password itself is already with the sign-in service and is not kept here. */
export async function startClock(db: PoolClient, org: string, tenant: string | null, person: { id: string; subject: string | null }, password: string, by: string) {
  await db.query(`insert into temporary_passwords (person_id, organisation_id, issued_ms, due_at, hash, set_by) values ($1, $2, $3, now() + make_interval(hours => $4), $5, $6)
    on conflict (person_id) do update set issued_ms = excluded.issued_ms, due_at = excluded.due_at, hash = excluded.hash, set_by = excluded.set_by, created_at = now()`, [person.id, org, person.subject ? await passwordChangedAt(tenant, person.subject) : 0, temporaryHours, hashOf(password), by]);
  await writeAudit(db, org, null, "password.temporary_set", { type: "person", id: person.id }, { by: "Vardren platform", hours: temporaryHours });
}

/** Runs at each sign-in. Someone who used an emailed link has already chosen their own password, so the clock stops. Otherwise it may have run out. */
export async function checkClock(claims: SessionClaims): Promise<void> {
  if (!claims.tenantId) return;
  const dev = claims.tenantId.startsWith("dev:"), org = (await appPool().query(dev ? "select id from organisation_for_slug($1)" : "select id from organisation_for_tenant($1)", [dev ? claims.tenantId.slice(4) : claims.tenantId])).rows[0]?.id as string | undefined;
  if (!org) return;
  const over = await withTenant(org, async (db) => {
    const t = (await db.query(`select t.person_id, t.issued_ms, t.due_at <= now() as over from temporary_passwords t join people x on x.id = t.person_id where ${dev ? "x.email" : "x.identity_subject"} = $1`, [dev ? claims.email : claims.subject])).rows[0];
    if (!t) return false;
    if (!dev && (await passwordChangedAt(claims.tenantId, claims.subject)) > Number(t.issued_ms)) {
      await db.query("delete from temporary_passwords where person_id = $1", [t.person_id]);
      await writeAudit(db, org, t.person_id, "password.changed", { type: "person", id: t.person_id }, { by: "email link" });
      return false;
    }
    return t.over as boolean;
  });
  if (over) throw new HttpError(403, "Your temporary password has run out. Choose “Forgotten it?” to get a link by email, or ask Vardren for a new one.", { code: "password-expired" });
}

const change = action(z.object({ password: newPassword, again: z.string().max(200) }), async ({ p, db, audit }, i) => {
  needRecentSignIn(p);
  if (i.password !== i.again) throw new HttpError(400, "The two passwords are different", { issues: [{ path: "again", message: "The two passwords are different" }] });
  const t = (await db.query("select t.hash, x.identity_subject from temporary_passwords t join people x on x.id = t.person_id where t.person_id = $1 for update of t", [p.id])).rows[0];
  if (!t) throw new HttpError(409, "You have already chosen your own password. To change it, use “Forgotten it?” on the sign-in page.");
  if (matches(i.password, t.hash)) throw new HttpError(400, "Choose a different password from the temporary one", { issues: [{ path: "password", message: "Choose a different password from the temporary one" }] });
  await db.query("delete from temporary_passwords where person_id = $1", [p.id]);
  await audit("password.changed", { type: "person", id: p.id });
  // Last, so a refusal here leaves the clock running. It also signs out everyone who used the old password.
  if (t.identity_subject) await setPassword(p.tenantId, t.identity_subject, i.password);
  // The sign-in service counts in whole seconds, so this browser is signed out directly as well.
  (await cookies()).delete(sessionCookie);
});
export const passwordActions = { "me.password": change };

type First = { id: string; name: string; email: string; subject: string | null; due_at: Date | null; over: boolean };
const firstOf = async (db: PoolClient): Promise<First | undefined> => (await db.query("select x.id, x.display_name as name, x.email, x.identity_subject as subject, t.due_at, coalesce(t.due_at <= now(), false) as over from people x left join temporary_passwords t on t.person_id = x.id where x.active and x.role = 'administrator' order by x.created_at, x.id limit 1")).rows[0];
/**
 * The first administrator, while they still need help getting in: they have never signed in, or have not yet replaced the temporary password.
 * After that nobody at Vardren can set it, because that would open the company's records without its agreement.
 */
export async function firstAdministrator(org: string): Promise<First | null> {
  const tenant = (await platformPool().query("select identity_tenant_id from organisations where id = $1", [org])).rows[0]?.identity_tenant_id as string | null, x = await withTenant(org, firstOf);
  return x && (x.due_at || (x.subject && !(await signedInBefore(tenant, x.subject)))) ? x : null;
}
export const setTemporary = { schema: z.object({ org: z.uuid(), password: newPassword }), run: async (a: PlatformAdmin, i: { org: string; password: string }) => {
  needRecentSignIn(a);
  const o = (await platformPool().query("select slug, legal_name, identity_tenant_id from organisations where id = $1", [i.org])).rows[0] as { slug: string; legal_name: string; identity_tenant_id: string | null } | undefined;
  if (!o) throw notFoundError("That organisation");
  const x = await firstAdministrator(i.org);
  if (!x) throw new HttpError(409, "Their administrator already has a password of their own. They can use “Forgotten it?” on the sign-in page.");
  if (x.subject) await setPassword(o.identity_tenant_id, x.subject, i.password);
  await withTenant(i.org, async (db) => {
    await startClock(db, i.org, o.identity_tenant_id, x, i.password, a.email);
    await db.query("insert into outbox (organisation_id, channel, payload) values ($1, 'email', $2)", [i.org, JSON.stringify({ to: x.email, subject: "Your Vardren account has a new temporary password", text: `Vardren has set a new temporary password for you at ${o.legal_name}. We will give it to you ourselves. It is never sent by email.\n\nYour organisation code is ${o.slug}. The password works for ${temporaryHours} hours, and you need to choose your own in that time.\n\nIf you did not expect this, tell us straight away.`, link: `${process.env.PUBLIC_URL ?? ""}/login` })]);
  });
  await platformPool().query("insert into platform_audit (actor, action, organisation_id, detail) values ($1, 'administrator.temporary_password_set', $2, '{}')", [a.email, i.org]);
} };
