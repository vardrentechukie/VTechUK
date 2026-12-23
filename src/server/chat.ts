import "server-only";
import type { PoolClient } from "pg";
import { z } from "zod";
import { action, inTenant } from "./action";
import { HttpError, notFoundError, refuse } from "./errors";
import { notify } from "./notify";
import type { Principal } from "./principal";

export type ChannelRow = { id: string; name: string; kind: "channel" | "direct" | "announcement"; site_id: string | null; members: string[] | null; unread: number; last_at: Date | null };
/** A channel is open to everyone, to people on its site, or to its members. Direct messages have exactly two members and nobody else, administrators included. */
const mine = "(case when c.members is not null then $1 = any(c.members) else c.site_id is null or c.site_id = any($2::uuid[]) end)";
const args = (p: Principal) => [p.id, p.siteIds];

export const listChannels = (p: Principal) => inTenant(p, async ({ db }) => (await db.query<ChannelRow>(
  `select c.id, c.kind, c.site_id, c.members,
     case when c.kind = 'direct' then coalesce((select display_name from people where id = any(c.members) and id <> $1), 'You') else c.name end as name,
     (select count(*)::int from messages m where m.channel_id = c.id and m.author_id <> $1 and m.created_at > coalesce(r.read_at, '-infinity')) as unread,
     (select max(created_at) from messages m where m.channel_id = c.id) as last_at
   from channels c left join channel_reads r on r.channel_id = c.id and r.person_id = $1 where ${mine} order by c.kind = 'direct', last_at desc nulls last, c.name`, args(p))).rows);
async function load(db: PoolClient, p: Principal, id: string): Promise<{ id: string; kind: string; members: string[] | null; site_id: string | null; name: string }> {
  const c = (await db.query(`select c.* from channels c where c.id = $3 and ${mine}`, [...args(p), id])).rows[0];
  if (!c) throw notFoundError("That channel");
  return c;
}
export type MessageRow = { id: string; body: string; created_at: Date; author_id: string; author: string };
export const readChannel = (p: Principal, id: string) => inTenant(p, async ({ db }) => {
  await load(db, p, id);
  const { rows } = await db.query<MessageRow>("select m.id, m.body, m.created_at, m.author_id, a.display_name as author from messages m join people a on a.id = m.author_id where m.channel_id = $1 order by m.created_at desc limit 200", [id]);
  await db.query("insert into channel_reads (organisation_id, channel_id, person_id) values ($1, $2, $3) on conflict (channel_id, person_id) do update set read_at = now()", [p.organisationId, id, p.id]);
  return rows.reverse();
});
/** For announcements: everyone it reaches, and whether they have opened it since the latest one was posted. */
export const announcementReaders = (p: Principal, id: string) => inTenant(p, async ({ db }) => {
  const c = await load(db, p, id);
  if (c.kind !== "announcement" || p.role === "officer") return null;
  const rows = (await db.query("select x.display_name as name, coalesce(r.read_at >= l.at, false) or l.author = x.id as read from people x cross join (select created_at as at, author_id as author from messages where channel_id = $1 order by created_at desc limit 1) l left join channel_reads r on r.channel_id = $1 and r.person_id = x.id where x.active and ($2::uuid is null or x.role = 'administrator' or $2 = any(x.site_ids)) order by 2, 1", [id, c.site_id])).rows as { name: string; read: boolean }[];
  return rows.length ? rows : null;
});
/** One message this person can read, to start a record from. */
export const messageFor = (p: Principal, id: string) => inTenant(p, async ({ db }) => {
  const m = (await db.query("select m.body, m.created_at, m.channel_id, a.display_name as author from messages m join people a on a.id = m.author_id where m.id = $1", [id])).rows[0] as { body: string; created_at: Date; channel_id: string; author: string } | undefined;
  if (!m) throw notFoundError("That message");
  return { ...m, siteId: (await load(db, p, m.channel_id)).site_id };
});
/** People you can message: anyone who shares a site with you, and administrators. */
export const contacts = (p: Principal) => inTenant(p, async ({ db }) => (await db.query("select id, display_name as name, role from people where active and id <> $1 and ($2 or role = 'administrator' or site_ids && $3::uuid[]) order by display_name", [p.id, p.role !== "officer", p.siteIds])).rows as { id: string; name: string; role: string }[]);

const send = action(z.object({ id: z.uuid(), channelId: z.uuid(), body: z.string().trim().min(1, "Write a message first").max(4000) }), async ({ p, db }, i) => {
  const c = await load(db, p, i.channelId);
  if (c.kind === "announcement" && p.role === "officer") throw refuse("Only supervisors can post announcements");
  const added = await db.query("insert into messages (id, organisation_id, channel_id, author_id, body) values ($1, $2, $3, $4, $5) on conflict (id) do nothing", [i.id, p.organisationId, i.channelId, p.id, i.body]);
  if (!added.rowCount) return;
  if (c.kind === "direct") await notify(db, p.organisationId, c.members!.filter((m) => m !== p.id), { title: "New message", body: p.name, href: `/messages/${c.id}` });
  if (c.kind === "announcement") await notify(db, p.organisationId, (await db.query("select id from people where active and id <> $1 and ($2::uuid is null or role = 'administrator' or $2 = any(site_ids))", [p.id, c.site_id])).rows.map((r) => r.id), { title: "New announcement", body: c.name, href: `/messages/${c.id}` });
});
const direct = action(z.object({ personId: z.uuid() }), async ({ p, db }, { personId }) => {
  if (personId === p.id) throw new HttpError(400, "Choose someone else");
  const members = [p.id, personId].sort();
  await db.query("select pg_advisory_xact_lock(hashtext($1))", [members.join()]);
  const known = (await db.query("select id from channels where kind = 'direct' and members = $1::uuid[]", [members])).rows[0];
  if (known) return { id: known.id };
  const other = (await db.query("select 1 from people where id = $1 and active and ($2 or role = 'administrator' or site_ids && $3::uuid[])", [personId, p.role !== "officer", p.siteIds])).rowCount;
  if (!other) throw notFoundError("That person");
  return { id: (await db.query("insert into channels (organisation_id, name, kind, members, created_by) values ($1, 'Direct', 'direct', $2, $3) returning id", [p.organisationId, members, p.id])).rows[0].id };
});
const create = action(z.object({ name: z.string().trim().min(2).max(60), kind: z.enum(["channel", "announcement"]), siteId: z.uuid().nullish().or(z.literal("").transform(() => null)) }), async ({ p, db, audit }, i) => {
  if (p.role === "officer") throw refuse();
  if (i.siteId && !p.siteIds.includes(i.siteId)) throw refuse("You are not assigned to that site");
  const { rows } = await db.query("insert into channels (organisation_id, name, kind, site_id, created_by) values ($1, $2, $3, $4, $5) returning id", [p.organisationId, i.name, i.kind, i.siteId ?? null, p.id]);
  await audit("channel.created", { type: "channel", id: rows[0].id }, { name: i.name });
  return { id: rows[0].id };
});
export const chatActions = { "chat.send": send, "chat.direct": direct, "chat.create": create };
