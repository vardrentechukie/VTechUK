import "server-only";
import { needsSecondStep } from "@/domain/access";
import type { PoolClient } from "pg";
import { homeFor, type Role } from "@/domain/access";
import { passwordProblem } from "@/domain/password";
import type { Letter } from "@/domain/letter";
import { whenText } from "@/domain/time";
import { fromBase32, setupAddress, slotOf, toBase32 } from "@/domain/totp";
import { randomBytes } from "node:crypto";
import { writeAudit } from "./action";
import { appPool, withPlatform, withTenant } from "./db";
import { HttpError } from "./errors";
import { setting, type GooglePerson } from "./google";
import { sendLetter } from "./mail";
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse, type AuthenticationResponseJSON, type AuthenticatorTransportFuture, type RegistrationResponseJSON } from "@simplewebauthn/server";
import { fingerprint, hashPassword, hashRecovery, leaked, newRecoveryCodes, newSecret, samePassword, seal, unseal } from "./secrets";

/** Development sign-in exists only outside production builds, and only when switched on. */
export const devMode = () => process.env.AUTH_MODE === "dev" && process.env.NODE_ENV !== "production";

/**
 * Where an account lives: one organisation's id, or "platform". The two kinds have the same columns in separate tables, used through separate
 * database roles, so a mistake in one cannot open the other.
 */
export type Realm = string;
const inRealm = <T>(realm: Realm, work: (db: PoolClient) => Promise<T>) => (realm === "platform" ? withPlatform(work) : withTenant(realm, work));
const at = (realm: Realm) => (realm === "platform" ? { logins: "platform_logins", sessions: "platform_sessions", steps: "platform_sign_in_steps", who: "email" } : { logins: "logins", sessions: "sessions", steps: "sign_in_steps", who: "person_id" });
/** This service only signs people in to its own side. */
const served = (realm: Realm) => { const s = process.env.SURFACE ?? "company"; return s === "all" || (realm === "platform") === (s === "platform"); };

export type Account = { realm: Realm; who: string; email: string; name: string; role: Role | "platform"; /** An officer who has been asked to use an app as well. */ strict?: boolean };
/** Every role, officers included (Cyber Essentials). Someone without an app yet is taken through setting one up at sign-in, never locked out; a passkey counts as both steps. */
const needsCode = (a: Account) => needsSecondStep(a.role) || a.strict === true;
/** Always on in the live system. Elsewhere it is a setting, so that tests can cover both. */
export const codesRequired = () => process.env.REQUIRE_MFA === "1" || Boolean(process.env.K_SERVICE);
async function accountBy(db: PoolClient, realm: Realm, by: { email: string } | { who: string }): Promise<Account | null> {
  const [column, value] = "email" in by ? ["email", by.email.trim().toLowerCase()] : [realm === "platform" ? "email" : "id", by.who];
  if (realm === "platform") { const r = (await db.query("select email from platform_admins where active and email = $1", [value])).rows[0]; return r ? { realm, who: r.email, email: r.email, name: r.email, role: "platform" } : null; }
  const r = (await db.query(`select p.id, p.email, p.display_name, p.role, p.mfa_required from people p join organisations o on o.id = p.organisation_id where p.active and o.status = 'active' and p.${column} = $1`, [value])).rows[0];
  return r ? { realm, who: r.id, email: r.email, name: r.display_name, role: r.role, strict: r.mfa_required } : null;
}
export async function realmFor(org: string | null): Promise<Realm | null> {
  const realm = org === null ? "platform" : ((await appPool().query("select id from organisation_for_slug($1)", [org.trim().toLowerCase()])).rows[0]?.id ?? null);
  return realm && served(realm) ? realm : null;
}
const record = (db: PoolClient, a: Account, what: string, detail: object = {}) => (a.realm === "platform"
  ? db.query("insert into platform_audit (actor, action, detail) values ($1, $2, $3)", [a.email, what, JSON.stringify(detail)])
  : writeAudit(db, a.realm, a.who, what, { type: "person", id: a.who }, detail));
const loginPage = (realm: Realm) => (realm === "platform" ? `${process.env.PLATFORM_URL ?? process.env.PUBLIC_URL ?? ""}/login${process.env.SURFACE === "all" ? "?platform=1" : ""}` : `${process.env.PUBLIC_URL ?? ""}/login`);
/** Tells the owner of an account about a change to it. The platform console has no outbox, so its few emails go straight away. */
async function tell(db: PoolClient, a: Account, subject: string, text: string, more: Partial<Letter> = {}) {
  const letter: Letter = { subject, text, kind: "Account security", name: a.realm === "platform" ? undefined : a.name, link: loginPage(a.realm), action: "Go to sign in", facts: [["Account", a.email], ["When", whenText(new Date())]], ...more };
  if (a.realm !== "platform") return void (await db.query("insert into outbox (organisation_id, channel, payload) values ($1, 'email', $2)", [a.realm, JSON.stringify({ to: a.email, ...letter, once: true })]));
  await sendLetter(a.email, letter).catch((error) => console.error("a platform email was not sent:", (error as Error).message));
}
const notYou: Partial<Letter> = { warning: "If this was not you, choose a new password straight away with “Forgotten it?” on the sign-in page, and tell your administrator." };

// ---------------------------------------------------------------- Tokens: which realm to look in, then 256 random bits. Only a hash is stored.
const shape = /^(platform|[0-9a-f]{8}-[0-9a-f-]{27})\.([A-Za-z0-9_-]{43})$/;
const split = (token: string) => { const m = shape.exec(token); return m && served(m[1]) ? { realm: m[1], hash: fingerprint(m[2]) } : null; };
async function step(db: PoolClient, a: Account, purpose: "code" | "enrol" | "password", minutes: number, payload: object = {}): Promise<string> {
  const secret = newSecret(), t = at(a.realm);
  await db.query(`delete from ${t.steps} where expires_at < now()`);
  await db.query(`insert into ${t.steps} (token_hash, ${t.who}, purpose, payload, expires_at) values ($1, $2, $3, $4, now() + make_interval(mins => $5))`, [fingerprint(secret), a.who, purpose, JSON.stringify(payload), minutes]);
  return `${a.realm}.${secret}`;
}

// ---------------------------------------------------------------- Sessions
export type SessionClaims = { realm: Realm; who: string; session: string; authTime: number; secondFactor: boolean };
export const sessionHours = 8;
/** Unused for this long, a session ends. Officers keep theirs for the shift, because they may have no signal. */
const idleMinutes = 120;
export async function readSession(cookie: string): Promise<SessionClaims | null> {
  if (cookie.startsWith("dev.")) return readDev(cookie);
  const token = split(cookie);
  if (!token) return null;
  const t = at(token.realm);
  return inRealm(token.realm, async (db) => {
    const s = (await db.query(`select id, ${t.who} as who, second_factor, extract(epoch from auth_at)::float8 as at, seen_at < now() - interval '5 minutes' as stale, seen_at < now() - make_interval(mins => $2) as idle from ${t.sessions} where token_hash = $1 and expires_at > now()`, [token.hash, idleMinutes])).rows[0];
    if (!s) return null;
    if (s.idle && (token.realm === "platform" || (await db.query("select 1 from people where id = $1 and role <> 'officer'", [s.who])).rowCount)) return null;
    if (s.stale) await db.query(`update ${t.sessions} set seen_at = now() where token_hash = $1`, [token.hash]);
    return { realm: token.realm, who: s.who, session: s.id, authTime: s.at, secondFactor: s.second_factor };
  });
}
export async function endSession(cookie: string): Promise<void> {
  const token = split(cookie);
  if (token) await inRealm(token.realm, (db) => db.query(`delete from ${at(token.realm).sessions} where token_hash = $1`, [token.hash]));
}
const endAll = (db: PoolClient, a: Account, except = "00000000-0000-0000-0000-000000000000") => db.query(`delete from ${at(a.realm).sessions} where ${at(a.realm).who} = $1 and id <> $2`, [a.who, except]);

type How = { method: "password" | "google" | "passkey"; device: string; /** A temporary password also ends the sessions it opened. */ until: string | null };
export type Outcome = { cookie: string; home: string; recovery?: string[] } | { step: "code"; token: string } | { step: "enrol"; token: string; secret: string; address: string };
async function open(db: PoolClient, a: Account, how: How, secondFactor: boolean): Promise<{ cookie: string; home: string }> {
  const t = at(a.realm), secret = newSecret();
  await db.query(`delete from ${t.sessions} where expires_at < now()`);
  await db.query(`insert into ${t.sessions} (token_hash, ${t.who}, second_factor, method, device, expires_at) values ($1, $2, $3, $4, $5, least(now() + make_interval(hours => $6), $7::timestamptz))`, [fingerprint(secret), a.who, secondFactor, how.method, how.device, sessionHours, how.until]);
  const l = (await db.query(`update ${t.logins} set last_sign_in_at = now() where ${t.who} = $1 returning temporary_until`, [a.who])).rows[0];
  await record(db, a, "session.started", { method: how.method, secondFactor });
  return { cookie: `${a.realm}.${secret}`, home: a.role === "platform" ? "/platform" : l?.temporary_until ? "/office/password" : homeFor(a.role) };
}
/** The first proof is done. Asks for the second, helps set it up, or lets them in if their role does not need one. */
async function proceed(db: PoolClient, a: Account, how: How): Promise<Outcome> {
  const l = (await db.query(`select totp_on_at from ${at(a.realm).logins} where ${at(a.realm).who} = $1`, [a.who])).rows[0];
  if (l?.totp_on_at) return { step: "code", token: await step(db, a, "code", 10, how) };
  if (needsCode(a) && codesRequired()) return enrolment(db, a, how);
  return open(db, a, how, false);
}
async function enrolment(db: PoolClient, a: Account, how: How | null) {
  const secret = toBase32(randomBytes(20));
  return { step: "enrol" as const, token: await step(db, a, "enrol", 15, { ...how, secret: seal(secret, a.who) }), secret, address: setupAddress(secret, a.email) };
}

// ---------------------------------------------------------------- Signing in. Failures are counted before the answer is known and saved even when it is wrong, so trying many at once gains nothing.
const mismatch = () => new HttpError(401, "Those details do not match, or there have been too many tries. Check them, or wait 15 minutes and try again.");
export async function withPassword(org: string | null, email: string, password: string, device: string): Promise<Outcome> {
  const realm = await realmFor(org), t = at(realm ?? "platform");
  const found = realm && (await inRealm(realm, async (db) => {
    const a = await accountBy(db, realm, { email });
    if (!a) return null;
    const l = (await db.query(`update ${t.logins} set failed = failed + 1, locked_until = case when failed >= 4 then now() + make_interval(mins => power(2, least(failed - 4, 4))::int) end
      where ${t.who} = $1 and password_hash is not null and (locked_until is null or locked_until < now()) returning password_hash, temporary_until::text, temporary_until <= now() as over`, [a.who])).rows[0];
    return l ? { a, l } : null;
  }));
  if (!(await samePassword(password, found ? found.l.password_hash : null)) || !found) throw mismatch();
  const done = await inRealm(realm!, async (db) => {
    // The password may have been changed while this one was being checked.
    if (!(await db.query(`update ${t.logins} set failed = 0, locked_until = null where ${t.who} = $1 and password_hash = $2`, [found.a.who, found.l.password_hash])).rowCount) return null;
    return found.l.over ? "over" : proceed(db, found.a, { method: "password", device, until: found.l.temporary_until });
  });
  if (!done) throw mismatch();
  if (done === "over") throw new HttpError(403, "Your temporary password has run out. Choose “Forgotten it?” to get a link by email, or ask Vardren for a new one.", { code: "password-expired" });
  return done;
}
const stranger = () => new HttpError(403, "No Vardren account here uses that Google address. Check the organisation code, or ask your administrator to invite it.");
/** Google has proved who runs the address. They still have to work here, and still need their code. */
export async function withGoogle(org: string | null, g: GooglePerson, device: string): Promise<Outcome> {
  const realm = await realmFor(org);
  if (!realm) throw stranger();
  return inRealm(realm, async (db) => {
    const a = await accountBy(db, realm, { email: g.email }), t = at(realm);
    if (!a) throw stranger();
    const l = (await db.query(`insert into ${t.logins} as l (${t.who}, google_sub) values ($1, $2) on conflict (${t.who}) do update set google_sub = coalesce(l.google_sub, excluded.google_sub) returning google_sub`, [a.who, g.sub])).rows[0];
    // The same address with a different Google account behind it: it was probably given to someone new.
    if (l.google_sub !== g.sub) throw new HttpError(403, "That address now belongs to a different Google account. Sign in with your password.");
    return proceed(db, a, { method: "google", device, until: null });
  });
}
/** The second proof: a code from the app, or one recovery code. Also finishes setting the app up. */
export async function withCode(token: string, code: string): Promise<{ cookie: string; home: string; recovery?: string[] }> {
  const k = split(token);
  const out = k && (await inRealm(k.realm, async (db) => {
    const t = at(k.realm), s = (await db.query(`update ${t.steps} set tries = tries + 1 where token_hash = $1 and purpose in ('code', 'enrol') and payload ? 'method' and expires_at > now() and tries < 5 returning ${t.who} as who, purpose, payload`, [k.hash])).rows[0];
    const a = s && (await accountBy(db, k.realm, { who: s.who }));
    if (!a) return "late";
    const { secret, ...how } = s.payload as How & { secret: string };
    const checked = s.purpose === "enrol" ? await turnOn(db, a, secret, code) : await spend(db, a, code);
    if (typeof checked === "string") return checked;
    await db.query(`delete from ${t.steps} where token_hash = $1`, [k.hash]);
    return { ...(await open(db, a, how, true)), ...checked };
  }));
  if (!out || out === "late") throw new HttpError(401, "That took too long. Sign in again.", { code: "start-again" });
  if (out === "wrong") throw new HttpError(401, "That code is not right. Use the newest one in your app.", { code: "wrong-code" });
  if (out === "locked") throw new HttpError(429, "Too many wrong codes. Wait 15 minutes and try again.");
  return out;
}
/** Counts first, then checks. The update holds the row, so the same code sent twice at once works once. */
async function spend(db: PoolClient, a: Account, code: string): Promise<"wrong" | "locked" | object> {
  const t = at(a.realm), l = (await db.query(`update ${t.logins} set code_failed = code_failed + 1, code_locked_until = case when code_failed >= 9 then now() + interval '15 minutes' end
    where ${t.who} = $1 and totp_on_at is not null and (code_locked_until is null or code_locked_until < now()) returning totp_secret, totp_step, code_failed, recovery`, [a.who])).rows[0];
  if (!l) return "locked";
  const typed = code.replace(/\s/g, ""), slot = slotOf(fromBase32(unseal(l.totp_secret, a.who)), typed, Date.now(), Number(l.totp_step)), spare = hashRecovery(code);
  if (slot !== null) await db.query(`update ${t.logins} set totp_step = $2, code_failed = 0, code_locked_until = null where ${t.who} = $1`, [a.who, slot]);
  else if (!/^\d*$/.test(typed) && l.recovery.includes(spare)) {
    await db.query(`update ${t.logins} set recovery = array_remove(recovery, $2), code_failed = 0, code_locked_until = null where ${t.who} = $1`, [a.who, spare]);
    await record(db, a, "mfa.recovery_used", { left: l.recovery.length - 1 });
    await tell(db, a, "A recovery code was used on your Vardren account", `Someone signed in with one of your recovery codes. You have ${l.recovery.length - 1} left.`, notYou);
  } else {
    if (l.code_failed === 10) { await record(db, a, "mfa.locked"); await tell(db, a, "Wrong codes on your Vardren account", "Someone entered the right password for your account, then ten wrong codes. Codes are switched off for 15 minutes.", { warning: "If this was not you, someone else knows your password. Choose a new one now with “Forgotten it?” on the sign-in page, and tell your administrator." }); }
    return "wrong";
  }
  return {};
}
async function turnOn(db: PoolClient, a: Account, sealed: string, code: string): Promise<"wrong" | { recovery: string[] }> {
  const t = at(a.realm), slot = slotOf(fromBase32(unseal(sealed, a.who)), code.replace(/\s/g, ""), Date.now());
  if (slot === null) return "wrong";
  const recovery = newRecoveryCodes();
  await db.query(`insert into ${t.logins} (${t.who}, totp_secret, totp_on_at, totp_step, recovery) values ($1, $2, now(), $3, $4) on conflict (${t.who}) do update set totp_secret = excluded.totp_secret, totp_on_at = now(), totp_step = excluded.totp_step, recovery = excluded.recovery, code_failed = 0, code_locked_until = null`, [a.who, sealed, slot, recovery.map(hashRecovery)]);
  await db.query(`delete from ${t.steps} where ${t.who} = $1 and purpose <> 'password'`, [a.who]);
  await record(db, a, "mfa.set_up");
  await tell(db, a, "An authenticator app was added to your Vardren account", `From now on you need its code to sign in.`, notYou);
  return { recovery };
}

// ---------------------------------------------------------------- Passwords
const refuse = (message: string, path = "password") => new HttpError(400, message, { issues: [{ path, message }] });
/** Slow, and may ask the public list of leaked passwords, so never call it inside a transaction. */
async function preparePassword(password: string, about: string[]): Promise<string> {
  const problem = passwordProblem(password, about);
  if (problem) throw refuse(problem);
  if (await leaked(password)) throw refuse("That password has appeared in a public leak, so attackers already try it. Choose another");
  return hashPassword(password);
}
export const prepareTemporary = (password: string, about: string[]) => preparePassword(password, about);
async function store(db: PoolClient, a: Account, hash: string, temporaryHours: number | null) {
  const t = at(a.realm);
  await db.query(`insert into ${t.logins} (${t.who}, password_hash, password_at, temporary_until) values ($1, $2, now(), now() + make_interval(hours => $3)) on conflict (${t.who}) do update set password_hash = excluded.password_hash, password_at = now(), temporary_until = excluded.temporary_until, failed = 0, locked_until = null`, [a.who, hash, temporaryHours]);
  await db.query(`delete from ${t.steps} where ${t.who} = $1`, [a.who]);
  await endAll(db, a);
}
/** A link for choosing a password. It works once. The secret is after the #, so it reaches no server log on the way. */
async function passwordLink(db: PoolClient, a: Account, minutes: number) {
  const base = loginPage(a.realm).replace(/\/login.*$/, "/login/new");
  return `${base}#${await step(db, a, "password", minutes)}`;
}
export async function invitation(db: PoolClient, org: string, personId: string): Promise<string> {
  const a = await accountBy(db, org, { who: personId });
  if (!a) throw new HttpError(409, "They need to be active first");
  return passwordLink(db, a, 7 * 24 * 60);
}
/** Says the same, and takes about as long, whether or not there is such an account. */
export async function forgotten(org: string | null, email: string): Promise<{ org: string | null }> {
  const realm = await realmFor(org);
  const [sent] = await Promise.all([realm && inRealm(realm, async (db) => {
    const a = await accountBy(db, realm, { email });
    if (!a) return null;
    await record(db, a, "password.link_asked");
    await tell(db, a, "Choose a new Vardren password", "We were asked for a link to choose a new password for your account.\n\nThe link works once, for one hour. If you use an authenticator app, you will still need its code to sign in.", { heading: "Choose a new password", action: "Choose a new password", link: await passwordLink(db, a, 60), warning: "If you did not ask for this, you can ignore this email. Your password stays the same unless the link is used." });
    return a.realm;
  }).catch((error) => { console.error("a password link was not made:", (error as Error).message); return null; }), new Promise((r) => setTimeout(r, 900))]);
  return { org: sent && sent !== "platform" ? sent : null };
}
export async function chooseByLink(token: string, password: string): Promise<{ platform: boolean }> {
  const k = split(token), gone = new HttpError(410, "This link has been used or has run out. On the sign-in page, choose “Forgotten it?” for a new one.", { code: "link-over" });
  if (!k) throw gone;
  const t = at(k.realm), live = (db: PoolClient, sql: string) => db.query(`${sql} where token_hash = $1 and purpose = 'password' and expires_at > now() ${sql.startsWith("delete") ? "returning" : ""} ${sql.startsWith("delete") ? `${t.who} as who` : ""}`, [k.hash]);
  const about = await inRealm(k.realm, async (db) => { const s = (await live(db, `select ${t.who} as who from ${t.steps}`)).rows[0]; return s ? accountBy(db, k.realm, { who: s.who }) : null; });
  if (!about) throw gone;
  const hash = await preparePassword(password, [about.email, about.name]);
  const done = await inRealm(k.realm, async (db) => {
    const s = (await live(db, `delete from ${t.steps}`)).rows[0], a = s && (await accountBy(db, k.realm, { who: s.who }));
    if (!a) return false;
    await store(db, a, hash, null);
    await record(db, a, "password.changed", { by: "email link" });
    await tell(db, a, "Your Vardren password was changed", `It was changed with a link sent to this address, and you have been signed out everywhere.`, notYou);
    return true;
  });
  if (!done) throw gone;
  return { platform: k.realm === "platform" };
}
export const temporaryHours = 24;
/** A password someone at Vardren chose for a company's first administrator. */
export async function setTemporaryPassword(db: PoolClient, org: string, personId: string, hash: string) {
  const a = await accountBy(db, org, { who: personId });
  if (!a) throw new HttpError(409, "They need to be active first");
  await store(db, a, hash, temporaryHours);
  await writeAudit(db, org, null, "password.temporary_set", { type: "person", id: personId }, { by: "Vardren platform", hours: temporaryHours });
}
/** For someone who lost their phone and their recovery codes. They set it up again at the next sign-in, and still need their password. */
export async function clearSecondFactor(db: PoolClient, org: string, personId: string, by: string) {
  const a = await accountBy(db, org, { who: personId });
  if (!a || !(await db.query("update logins set totp_secret = null, totp_on_at = null, totp_step = 0, recovery = '{}', code_failed = 0, code_locked_until = null where person_id = $1 and totp_on_at is not null", [personId])).rowCount) throw new HttpError(409, "They have no authenticator app set up");
  await db.query("delete from sign_in_steps where person_id = $1", [personId]);
  await endAll(db, a);
  await tell(db, a, "Your Vardren authenticator app was removed", `${by} removed it, and you have been signed out. You will set one up again the next time you sign in.`, notYou);
}

// ---------------------------------------------------------------- Looking after your own account. The caller has checked who this is.
export type Me = { realm: Realm; who: string; session: string };
const mine = async <T>(me: Me, work: (db: PoolClient, a: Account, t: ReturnType<typeof at>) => Promise<T>) => inRealm(me.realm, async (db) => {
  const a = await accountBy(db, me.realm, { who: me.who });
  if (!a) throw new HttpError(401, "Your session has ended. Sign in again.", { code: "signed-out" });
  return work(db, a, at(me.realm));
});
export const mySecurity = (me: Me) => mine(me, async (db, a, t) => {
  const l = (await db.query(`select password_hash is not null as has_password, password_at, temporary_until, totp_on_at, cardinality(recovery) as codes, google_sub is not null as google from ${t.logins} where ${t.who} = $1`, [a.who])).rows[0];
  const sessions = (await db.query(`select id, device, method, auth_at, seen_at from ${t.sessions} where ${t.who} = $1 and expires_at > now() order by seen_at desc limit 30`, [a.who])).rows as { id: string; device: string; method: string; auth_at: Date; seen_at: Date }[];
  return { hasPassword: Boolean(l?.has_password), passwordAt: (l?.password_at ?? null) as Date | null, temporary: Boolean(l?.temporary_until), appSince: (l?.totp_on_at ?? null) as Date | null, codes: (l?.codes ?? 0) as number, google: Boolean(l?.google), mayTurnOff: !needsCode(a), here: me.session, sessions };
});
export async function changePassword(me: Me, current: string, password: string): Promise<void> {
  const before = await mine(me, async (db, a, t) => ({ a, l: (await db.query(`select password_hash, temporary_until, locked_until > now() as locked from ${t.logins} where ${t.who} = $1`, [a.who])).rows[0] as { password_hash: string | null; temporary_until: Date | null; locked: boolean } | undefined }));
  // Someone at a computer left signed in must not be able to guess here either.
  if (before.l?.password_hash && !before.l.temporary_until) {
    if (before.l.locked || !(await samePassword(current, before.l.password_hash))) {
      await mine(me, (db, a, t) => db.query(`update ${t.logins} set failed = failed + 1, locked_until = case when failed >= 4 then now() + make_interval(mins => power(2, least(failed - 4, 4))::int) end where ${t.who} = $1 and (locked_until is null or locked_until < now())`, [a.who]));
      throw refuse("That is not your current password, or there have been too many tries", "current");
    }
  }
  if (before.l?.password_hash && (await samePassword(password, before.l.password_hash))) throw refuse(before.l.temporary_until ? "Choose a different password from the temporary one" : "That is already your password");
  const hash = await preparePassword(password, [before.a.email, before.a.name]);
  await mine(me, async (db, a) => { await store(db, a, hash, null); await record(db, a, "password.changed"); await tell(db, a, "Your Vardren password was changed", `You have been signed out everywhere.`, notYou); });
}
export const startApp = (me: Me) => mine(me, (db, a) => enrolment(db, a, null));
export async function confirmApp(me: Me, token: string, code: string): Promise<{ recovery: string[] }> {
  const k = split(token);
  const out = k && k.realm === me.realm && (await mine(me, async (db, a, t) => {
    const s = (await db.query(`update ${t.steps} set tries = tries + 1 where token_hash = $1 and ${t.who} = $2 and purpose = 'enrol' and expires_at > now() and tries < 5 returning payload`, [k.hash, a.who])).rows[0];
    if (!s) return "late";
    const done = await turnOn(db, a, s.payload.secret, code);
    if (done !== "wrong") await endAll(db, a, me.session);
    return done;
  }));
  if (!out || out === "late") throw new HttpError(409, "That took too long. Start again.", { code: "start-again" });
  if (out === "wrong") throw refuse("That code is not right. Use the newest one in your app", "code");
  return out;
}
export const freshCodes = (me: Me) => mine(me, async (db, a, t) => {
  const recovery = newRecoveryCodes();
  if (!(await db.query(`update ${t.logins} set recovery = $2 where ${t.who} = $1 and totp_on_at is not null`, [a.who, recovery.map(hashRecovery)])).rowCount) throw new HttpError(409, "Set up an authenticator app first");
  await record(db, a, "mfa.codes_replaced");
  await tell(db, a, "New recovery codes for your Vardren account", `The old ones no longer work.`, notYou);
  return { recovery };
});
export const removeApp = (me: Me) => mine(me, async (db, a, t) => {
  // Without an app, a passkey is the only second step left, so one must exist first.
  const passkeys = a.realm === "platform" ? 0 : (await db.query("select count(*)::int as n from passkeys where person_id = $1", [a.who])).rows[0].n as number;
  if (needsCode(a) && !passkeys) throw new HttpError(403, "Every account needs a second step. Add a passkey first, or replace the app with another.");
  await db.query(`update ${t.logins} set totp_secret = null, totp_on_at = null, recovery = '{}' where ${t.who} = $1`, [a.who]);
  await record(db, a, "mfa.removed");
  await tell(db, a, "Your Vardren authenticator app was removed", `You now sign in with your password alone.`, notYou);
});
export const endMine = (me: Me, id: string | null) => mine(me, async (db, a, t) => { if (id) await db.query(`delete from ${t.sessions} where id = $1 and ${t.who} = $2`, [id, a.who]); else await endAll(db, a, me.session); await record(db, a, "session.ended_elsewhere"); });

// ---------------------------------------------------------------- Development only
export const devSession = (org: string | null, email: string) => `dev.${Buffer.from(JSON.stringify({ org, email: email.toLowerCase(), at: Math.floor(Date.now() / 1000) })).toString("base64url")}`;
async function readDev(cookie: string): Promise<SessionClaims | null> {
  if (!devMode()) return null;
  try {
    const v = JSON.parse(Buffer.from(cookie.slice(4), "base64url").toString("utf8")), realm = await realmFor(v.org ?? null), a = realm && (await inRealm(realm, (db) => accountBy(db, realm, { email: String(v.email) })));
    return a ? { realm: a.realm, who: a.who, session: "00000000-0000-0000-0000-000000000000", authTime: Number(v.at), secondFactor: true } : null;
  } catch { return null; }
}
export const googleOn = () => Boolean(setting("GOOGLE_CLIENT_ID"));

// ---------------------------------------------------------------- Passkeys: Face ID, a fingerprint or a security key. The device proves the person (user verification is
// required), so a passkey counts as both proofs. A passkey belongs to the address it was made on, and every challenge works once, for five minutes.
export type Place = { rpID: string; origin: string };
type Key = { id: string; credential_id: string; public_key: Buffer; counter: string; transports: string[]; person_id: string };
const challengeIn = (response: { response: { clientDataJSON: string } }) => { try { return String(JSON.parse(Buffer.from(response.response.clientDataJSON, "base64url").toString("utf8")).challenge ?? ""); } catch { return ""; } };
async function saveChallenge(db: PoolClient, purpose: "add" | "sign_in", challenge: string, who: string | null) {
  await db.query("delete from passkey_challenges where expires_at < now()");
  await db.query("insert into passkey_challenges (challenge_hash, person_id, purpose, expires_at) values ($1, $2, $3, now() + interval '5 minutes')", [fingerprint(challenge), who, purpose]);
}
const takeChallenge = async (db: PoolClient, purpose: "add" | "sign_in", challenge: string, who: string | null) => Boolean(challenge) && Boolean((await db.query("delete from passkey_challenges where challenge_hash = $1 and purpose = $2 and expires_at > now() and person_id is not distinct from $3 returning 1", [fingerprint(challenge), purpose, who])).rowCount);
const companyOnly = (me: Me) => { if (me.realm === "platform") throw new HttpError(400, "Passkeys are for company accounts"); };

export const myPasskeys = (me: Me) => me.realm === "platform" ? Promise.resolve([]) : mine(me, async (db, a) => (await db.query("select id, name, created_at, last_used_at from passkeys where person_id = $1 order by created_at", [a.who])).rows as { id: string; name: string; created_at: Date; last_used_at: Date | null }[]);
export async function passkeyOptions(me: Me, place: Place) {
  companyOnly(me);
  return mine(me, async (db, a) => {
    const have = (await db.query("select credential_id, transports from passkeys where person_id = $1 and rp_id = $2", [a.who, place.rpID])).rows as { credential_id: string; transports: string[] }[];
    const o = await generateRegistrationOptions({ rpName: "Vardren", rpID: place.rpID, userName: a.email, userDisplayName: a.name, userID: new TextEncoder().encode(a.who), attestationType: "none",
      excludeCredentials: have.map((c) => ({ id: c.credential_id, transports: c.transports as AuthenticatorTransportFuture[] })), authenticatorSelection: { residentKey: "required", userVerification: "required" } });
    await saveChallenge(db, "add", o.challenge, a.who);
    return o;
  });
}
export async function addPasskey(me: Me, place: Place, response: RegistrationResponseJSON, name: string) {
  companyOnly(me);
  const challenge = challengeIn(response);
  if (!(await mine(me, (db, a) => takeChallenge(db, "add", challenge, a.who)))) throw new HttpError(400, "That took too long. Try again.");
  return mine(me, async (db, a) => {
    const v = await verifyRegistrationResponse({ response, expectedChallenge: challenge, expectedOrigin: place.origin, expectedRPID: place.rpID, requireUserVerification: true }).catch(() => null);
    if (!v?.verified || !v.registrationInfo) throw new HttpError(400, "That passkey could not be checked. Try again.");
    const c = v.registrationInfo.credential;
    if ((await db.query("select count(*)::int as n from passkeys where person_id = $1", [a.who])).rows[0].n >= 10) throw new HttpError(409, "You already have ten passkeys. Remove one first.");
    await db.query("insert into passkeys (person_id, credential_id, public_key, counter, transports, name, rp_id) values ($1, $2, $3, $4, $5, $6, $7) on conflict (organisation_id, credential_id) do nothing", [a.who, c.id, Buffer.from(c.publicKey), c.counter, c.transports ?? [], name, place.rpID]);
    await record(db, a, "passkey.added", { name });
    await tell(db, a, "A passkey was added to your Vardren account", `“${name}” can now sign in to your account with Face ID, a fingerprint or a screen lock.`, notYou);
  });
}
export async function removePasskey(me: Me, id: string) {
  companyOnly(me);
  return mine(me, async (db, a) => {
    const r = (await db.query("delete from passkeys where id = $1 and person_id = $2 returning name", [id, a.who])).rows[0];
    if (!r) throw new HttpError(404, "That passkey has already gone");
    await record(db, a, "passkey.removed", { name: r.name });
    await tell(db, a, "A passkey was removed from your Vardren account", `“${r.name}” can no longer sign in to your account.`, notYou);
  });
}
const noKey = () => new HttpError(401, "That passkey is not set up for this company. Sign in with your password, then add it under Your sign-in.");
export async function passkeySignInOptions(org: string | null, place: Place) {
  const realm = await realmFor(org);
  if (!realm || realm === "platform") throw new HttpError(400, "Enter your organisation code first");
  return inRealm(realm, async (db) => {
    const o = await generateAuthenticationOptions({ rpID: place.rpID, userVerification: "required", allowCredentials: [] });
    await saveChallenge(db, "sign_in", o.challenge, null);
    return o;
  });
}
export async function withPasskey(org: string | null, place: Place, response: AuthenticationResponseJSON, device: string): Promise<Outcome> {
  const realm = await realmFor(org);
  if (!realm || realm === "platform") throw noKey();
  // The challenge is spent in its own transaction, so a failed answer cannot leave it usable.
  const challenge = challengeIn(response);
  if (!(await inRealm(realm, (db) => takeChallenge(db, "sign_in", challenge, null)))) throw new HttpError(401, "That took too long. Try again.", { code: "start-again" });
  return inRealm(realm, async (db) => {
    const k = (await db.query("select id, credential_id, public_key, counter::text, transports, person_id from passkeys where credential_id = $1 and rp_id = $2", [response.id, place.rpID])).rows[0] as Key | undefined;
    const a = k && (await accountBy(db, realm, { who: k.person_id }));
    if (!k || !a) throw noKey();
    // The passkey names whose it is. It must be the same person.
    if (response.response.userHandle && Buffer.from(response.response.userHandle, "base64url").toString("utf8") !== a.who) throw noKey();
    const v = await verifyAuthenticationResponse({ response, expectedChallenge: challenge, expectedOrigin: place.origin, expectedRPID: place.rpID, requireUserVerification: true,
      credential: { id: k.credential_id, publicKey: new Uint8Array(k.public_key), counter: Number(k.counter), transports: k.transports as AuthenticatorTransportFuture[] } }).catch(() => null);
    if (!v?.verified) throw noKey();
    await db.query("update passkeys set counter = $2, last_used_at = now() where id = $1", [k.id, v.authenticationInfo.newCounter]);
    return open(db, a, { method: "passkey", device, until: null }, true);
  });
}
