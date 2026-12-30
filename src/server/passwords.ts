import "server-only";
import type { Letter } from "@/domain/letter";
import { whenText } from "@/domain/time";
import type { PoolClient } from "pg";
import { z } from "zod";
import { platformPool, withTenant } from "./db";
import { HttpError, notFoundError } from "./errors";
import { addPasskey, passkeyOptions, removePasskey, changePassword, clearSecondFactor, confirmApp, endMine, freshCodes, prepareTemporary, removeApp, setTemporaryPassword, startApp, temporaryHours, type Me } from "./identity";
import { passkeyPlace } from "./passkey-place";
import { dropCookie, needRecentSignIn, type PlatformAdmin, type Principal } from "./principal";

export const meOf = (p: Principal): Me => ({ realm: p.organisationId, who: p.id, session: p.session });
export const meOfPlatform = (a: PlatformAdmin): Me => ({ realm: "platform", who: a.email, session: a.session });
const none = z.object({}), text = (max: number) => z.string().max(max);
const typed = { password: z.object({ current: text(1000).default(""), password: text(1000), again: text(1000) }), confirm: z.object({ token: text(120), code: z.string().trim().min(1, "Enter the code").max(40) }), end: z.object({ id: z.uuid().nullable().default(null) }) };
async function newOne(me: Me, i: z.output<typeof typed.password>) {
  if (i.password !== i.again) throw new HttpError(400, "The two passwords are different", { issues: [{ path: "again", message: "The two passwords are different" }] });
  await changePassword(me, i.current, i.password);
  await dropCookie();
}
/** The same few things for company people and for Vardren staff. Everything that could lock someone out, or let someone else in, needs a sign-in from the last 15 minutes. */
const both = {
  "me.password": { schema: typed.password, recent: true, run: newOne },
  "me.app.start": { schema: none, recent: true, run: (me: Me) => startApp(me) },
  "me.app.confirm": { schema: typed.confirm, recent: true, run: (me: Me, i: z.output<typeof typed.confirm>) => confirmApp(me, i.token, i.code) },
  "me.app.remove": { schema: none, recent: true, run: (me: Me) => removeApp(me) },
  "me.codes": { schema: none, recent: true, run: (me: Me) => freshCodes(me) },
  "me.sessions.end": { schema: typed.end, recent: false, run: (me: Me, i: z.output<typeof typed.end>) => endMine(me, i.id) },
} as const;
type Work = (me: Me, i: never) => Promise<unknown>;
type Own<P> = Record<string, { schema: z.ZodType; run: (p: P, i: unknown) => Promise<unknown> }>;
const owned = <P extends { authTime: number }>(me: (p: P) => Me, set: Record<string, { schema: z.ZodType; recent: boolean; run: unknown }> = both): Own<P> => Object.fromEntries(Object.entries(set).map(([name, a]) => [name, { schema: a.schema as z.ZodType, run: async (p: P, i: unknown) => { if (a.recent) needRecentSignIn(p); return (a.run as Work)(me(p), i as never); } }]));
/** Passkeys are for company accounts only. Adding or removing one needs a recent sign-in, like the app. */
const passkeyActions = {
  "me.passkey.options": { schema: none, recent: true, run: async (me: Me) => passkeyOptions(me, await passkeyPlace()) },
  "me.passkey.add": { schema: z.object({ name: z.string().trim().min(1, "Give it a name").max(80), response: z.object({ id: text(1400), rawId: text(1400), type: z.literal("public-key"), response: z.object({ clientDataJSON: text(4000), attestationObject: text(8000) }).passthrough() }).passthrough() }), recent: true, run: async (me: Me, i: { name: string; response: unknown }) => addPasskey(me, await passkeyPlace(), i.response as never, i.name) },
  "me.passkey.remove": { schema: z.object({ id: z.uuid() }), recent: true, run: (me: Me, i: { id: string }) => removePasskey(me, i.id) },
} as const;
export const accountActions = { ...owned(meOf), ...owned(meOf, passkeyActions) };
export const platformPasswordActions = owned(meOfPlatform);

type First = { id: string; name: string; email: string; due_at: Date | null; over: boolean };
const firstOf = async (db: PoolClient): Promise<(First & { settled: boolean }) | undefined> => (await db.query("select x.id, x.display_name as name, x.email, l.temporary_until as due_at, coalesce(l.temporary_until <= now(), false) as over, l.person_id is not null and l.temporary_until is null and (l.password_hash is not null or l.last_sign_in_at is not null) as settled from people x left join logins l on l.person_id = x.id where x.active and x.role = 'administrator' order by x.created_at, x.id limit 1")).rows[0];
/**
 * The first administrator, while they still need help getting in: they have no password of their own yet.
 * After that nobody at Vardren can set it, because that would open the company's records without its agreement.
 */
export async function firstAdministrator(org: string): Promise<First | null> {
  const x = await withTenant(org, firstOf);
  return x && !x.settled ? x : null;
}
type Org = { slug: string; legal_name: string };
const orgOf = async (id: string): Promise<Org> => { const o = (await platformPool().query("select slug, legal_name from organisations where id = $1", [id])).rows[0]; if (!o) throw notFoundError("That organisation"); return o; };
const log = (a: PlatformAdmin, what: string, org: string) => platformPool().query("insert into platform_audit (actor, action, organisation_id, detail) values ($1, $2, $3, '{}')", [a.email, what, org]);
export const setTemporary = { schema: z.object({ org: z.uuid(), password: text(1000) }), run: async (a: PlatformAdmin, i: { org: string; password: string }) => {
  needRecentSignIn(a);
  const o = await orgOf(i.org), settled = () => new HttpError(409, "Their administrator already has a password of their own. They can use “Forgotten it?” on the sign-in page.");
  const first = await firstAdministrator(i.org);
  if (!first) throw settled();
  const hash = await prepareTemporary(i.password, [first.email, first.name, o.legal_name]);
  await withTenant(i.org, async (db) => {
    const x = await firstOf(db);
    if (!x || x.settled) throw settled();
    await setTemporaryPassword(db, i.org, x.id, hash);
    await db.query("insert into outbox (organisation_id, channel, payload) values ($1, 'email', $2)", [i.org, JSON.stringify({ to: x.email, subject: "Your Vardren account has a new temporary password", kind: "Account security", name: x.name, heading: "You have a new temporary password", text: `Vardren has set a new temporary password for you. We will give it to you ourselves. It is never sent by email.\n\nSign in with it and choose your own within ${temporaryHours} hours.`, facts: [["Organisation", o.legal_name], ["Organisation code", o.slug], ["Your email", x.email]], action: "Go to sign in", link: `${process.env.PUBLIC_URL ?? ""}/login`, warning: "If you were not expecting this, tell your contact at Vardren straight away." } satisfies Letter & { to: string })]);
  });
  await log(a, "administrator.temporary_password_set", i.org);
} };
/** An administrator who lost their phone and their recovery codes, with nobody else at the company to help. Everyone who runs that company is told. */
export const removeAdminApp = { schema: z.object({ org: z.uuid(), email: z.email("Enter their work email").transform((e) => e.toLowerCase()) }), run: async (a: PlatformAdmin, i: { org: string; email: string }) => {
  needRecentSignIn(a);
  await orgOf(i.org);
  await withTenant(i.org, async (db) => {
    const x = (await db.query("select id, display_name from people where active and role = 'administrator' and email = $1", [i.email])).rows[0];
    if (!x) throw notFoundError("An administrator with that email");
    await clearSecondFactor(db, i.org, x.id, "Vardren support");
    await db.query("insert into audit_events (organisation_id, action, target_type, target_id, detail) values ($1, 'mfa.reset', 'person', $2, '{\"by\": \"Vardren platform\"}')", [i.org, x.id]);
    await db.query("insert into outbox (organisation_id, channel, payload) select $1, 'email', $3::jsonb || jsonb_build_object('to', email, 'name', display_name) from people where active and role = 'administrator' and id <> $2", [i.org, x.id, JSON.stringify({ subject: "Vardren support removed an authenticator app", kind: "Account security", text: `Vardren support was asked to remove the authenticator app for ${x.display_name}, and has done so. They still need their password, and will set up an app again when they next sign in.`, facts: [["Administrator", x.display_name], ["When", whenText(new Date())]], action: "See your people", link: `${process.env.PUBLIC_URL ?? ""}/office/people`, warning: "If you were not expecting this, speak to them, then tell your contact at Vardren straight away." } satisfies Letter)]);
  });
  await log(a, "administrator.mfa_reset", i.org);
} };
