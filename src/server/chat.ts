import "server-only";
import type { PoolClient } from "pg";
import { z } from "zod";
import { action, inTenant } from "./action";
import { HttpError, notFoundError, refuse } from "./errors";
import { notify } from "./notify";
import { need, needRecentSignIn, type Principal } from "./principal";
import { acceptUpload, uploadTarget } from "./storage";
import { scan, settle } from "./scan";

/*
 * Who can read a channel
 * - direct, and private groups (members set): the members, and nobody else. Administrators included.
 * - client: staff who are not officers and cover its site (administrators cover every site), and the client's own portal users for that site.
 *   Nothing else is ever visible to a client, and officers never see client conversations.
 * - everything else: people at its site (or everyone when it has none), with one of its roles when it has some, and anyone named in `also`.
 *   A contract channel takes its contract's site. A thread on an incident or a control-room handover takes the record's site, and is for
 *   supervisors, controllers and administrators there plus whoever wrote the record.
 */
export type ChannelKind = "channel" | "direct" | "announcement" | "thread" | "client";
const staffRoles = ["supervisor", "controller", "administrator"];
const mine = `(case when c.members is not null then $1 = any(c.members)
  when c.kind = 'client' then $3 <> 'officer' and ($3 = 'administrator' or c.site_id = any($2::uuid[]))
  else $1 = any(c.also) or ((c.site_id is null or $3 = 'administrator' or c.site_id = any($2::uuid[])) and (c.roles is null or $3 = 'administrator' or $3 = any(c.roles))) end)`;
const args = (p: Principal) => [p.id, p.siteIds, p.role];
/** The same rule, for every active person at once. */
const audienceSql = `select x.id from people x, channels c where c.id = $1 and x.active and (case when c.members is not null then x.id = any(c.members)
  when c.kind = 'client' then x.role <> 'officer' and (x.role = 'administrator' or c.site_id = any(x.site_ids))
  else x.id = any(c.also) or ((c.site_id is null or x.role = 'administrator' or c.site_id = any(x.site_ids)) and (c.roles is null or x.role = 'administrator' or x.role = any(c.roles))) end)`;
export const audience = async (db: PoolClient, id: string) => (await db.query(audienceSql, [id])).rows.map((r) => r.id as string);

export type ChannelRow = { id: string; name: string; kind: ChannelKind; site_id: string | null; site: string | null; members: string[] | null; roles: string[] | null; topic: string; unread: number; last_at: Date | null; last: string | null; held: boolean; archived: boolean; to_ack: number; record_id: string | null };
const channelSelect = `select c.id, c.kind, c.site_id, s.name as site, c.members, c.roles, c.topic, c.record_id, c.hold_at is not null as held, c.archived_at is not null as archived,
     case when c.kind = 'direct' then coalesce((select string_agg(display_name, ', ') from people where id = any(c.members) and id <> $1), 'You') else c.name end as name,
     (select count(*)::int from messages m where m.channel_id = c.id and coalesce(m.author_id <> $1, true) and m.created_at > coalesce(r.read_at, '-infinity')) as unread,
     (select max(created_at) from messages m where m.channel_id = c.id) as last_at,
     (select case when w.message_id is not null then 'Message withdrawn' else left(m.body, 120) end from messages m left join message_withdrawals w on w.message_id = m.id where m.channel_id = c.id order by m.created_at desc limit 1) as last,
     (select count(*)::int from messages m where m.channel_id = c.id and m.needs_ack and m.created_at > now() - interval '90 days' and coalesce(m.author_id <> $1, true) and not exists (select 1 from message_acks a where a.message_id = m.id and a.person_id = $1) and not exists (select 1 from message_withdrawals w where w.message_id = m.id)) as to_ack
   from channels c left join sites s on s.id = c.site_id left join channel_reads r on r.channel_id = c.id and r.person_id = $1`;

/** Every conversation this person can see. Opening the list counts as delivery: what was there has reached their app. */
export const listChannels = (p: Principal) => inTenant(p, async ({ db }) => {
  const rows = (await db.query<ChannelRow>(`${channelSelect} where ${mine} order by c.archived_at is not null, last_at desc nulls last, c.name`, args(p))).rows;
  if (rows.length) await db.query("insert into channel_deliveries (organisation_id, channel_id, person_id) select $1, x, $2 from unnest($3::uuid[]) x on conflict (channel_id, person_id) do update set delivered_at = now()", [p.organisationId, p.id, rows.map((r) => r.id)]);
  return rows;
});
async function load(db: PoolClient, p: Principal, id: string) {
  const c = (await db.query(`select c.* from channels c where c.id = $4 and ${mine}`, [...args(p), id])).rows[0] as { id: string; kind: ChannelKind; name: string; members: string[] | null; site_id: string | null; record_id: string | null; client_id: string | null; roles: string[] | null; hold_at: Date | null; archived_at: Date | null; created_by: string | null } | undefined;
  if (!c) throw notFoundError("That conversation");
  return c;
}
const canPost = (p: Principal, c: { kind: ChannelKind; archived_at: Date | null }) => !c.archived_at && (c.kind !== "announcement" || p.role !== "officer") && (c.kind !== "client" || p.role !== "officer");

export type FileRow = { id: string; filename: string; mime: string; size_bytes: number; status: "uploading" | "checking" | "clean" | "blocked" | "failed"; mine: boolean };
export type MessageRow = { id: string; body: string; created_at: Date; author_id: string | null; author: string; from_client: boolean; kind: "text" | "announcement" | "emergency" | "system"; needs_ack: boolean; acked: boolean; withdrawn: boolean; files: FileRow[];
  /** For your own messages: sent, delivered or read, and how many of how many have read it. */ receipt?: { state: "sent" | "delivered" | "read"; read: number; of: number } };
export type ChannelView = { channel: ChannelRow; canPost: boolean; messages: MessageRow[]; acks: { message: string; done: { name: string; at: Date }[]; waiting: string[] }[]; people: number };

/** One conversation: its messages, receipts on yours, and for announcements that must be acknowledged, who has and who has not. */
export const readChannel = (p: Principal, id: string) => inTenant(p, async ({ db }) => {
  const c = await load(db, p, id);
  const channel = (await db.query<ChannelRow>(`${channelSelect} where c.id = $2`, [p.id, id])).rows[0];
  const rows = (await db.query(`select m.id, m.body, m.created_at, m.author_id, m.kind, m.needs_ack, coalesce(a.display_name, cu.name || ' (' || cl.title || ')', 'Vardren') as author, m.client_author_id is not null as from_client,
      exists (select 1 from message_acks k where k.message_id = m.id and k.person_id = $2) as acked, w.message_id is not null as withdrawn
    from messages m left join people a on a.id = m.author_id left join client_users cu on cu.id = m.client_author_id left join items cl on cl.id = cu.client_id left join message_withdrawals w on w.message_id = m.id
    where m.channel_id = $1 order by m.created_at desc limit 200`, [id, p.id])).rows.reverse();
  const files = (await db.query("select id, message_id, filename, mime, size_bytes::int, status, uploaded_by = $2 as mine from message_files where message_id = any($1::uuid[]) order by created_at", [rows.map((r) => r.id), p.id])).rows;
  const everyone = (await audience(db, id)).filter((x) => x !== p.id);
  const reads = (await db.query("select person_id, read_at from channel_reads where channel_id = $1 and person_id = any($2::uuid[])", [id, everyone])).rows as { person_id: string; read_at: Date }[];
  const got = (await db.query("select person_id, delivered_at from channel_deliveries where channel_id = $1 and person_id = any($2::uuid[])", [id, everyone])).rows as { person_id: string; delivered_at: Date }[];
  const messages: MessageRow[] = rows.map((m) => {
    const withdrawn = m.withdrawn as boolean;
    const out: MessageRow = { ...m, body: withdrawn ? "" : m.body, files: withdrawn ? [] : files.filter((f) => f.message_id === m.id).map(({ message_id: _, ...f }) => f) } as MessageRow;
    if (m.author_id === p.id && everyone.length) {
      const read = reads.filter((r) => r.read_at >= m.created_at).length, delivered = got.filter((g) => g.delivered_at >= m.created_at).length;
      out.receipt = { state: read === everyone.length ? "read" : delivered + read > 0 ? "delivered" : "sent", read, of: everyone.length };
    }
    return out;
  });
  const acks: ChannelView["acks"] = [];
  if (p.role !== "officer") for (const m of messages.filter((x) => x.needs_ack && !x.withdrawn).slice(-5)) {
    const done = (await db.query("select x.display_name as name, k.at from message_acks k join people x on x.id = k.person_id where k.message_id = $1 order by k.at", [m.id])).rows;
    const waiting = (await db.query("select display_name from people where id = any($1::uuid[]) and id <> $2 and id not in (select person_id from message_acks where message_id = $3) order by display_name", [everyone, m.author_id ?? p.id, m.id])).rows.map((r) => r.display_name as string);
    acks.push({ message: m.id, done, waiting });
  }
  await db.query("insert into channel_reads (organisation_id, channel_id, person_id) values ($1, $2, $3) on conflict (channel_id, person_id) do update set read_at = now()", [p.organisationId, id, p.id]);
  await db.query("insert into channel_deliveries (organisation_id, channel_id, person_id) values ($1, $2, $3) on conflict (channel_id, person_id) do update set delivered_at = now()", [p.organisationId, id, p.id]);
  return { channel, canPost: canPost(p, c), messages, acks, people: everyone.length + 1 } satisfies ChannelView;
});

/** Announcements this person must acknowledge and has not. Shown across the app until they do. */
export const waitingAcks = (p: Principal) => inTenant(p, async ({ db }) => (await db.query(`select m.id, m.body, m.created_at, c.id as channel_id, c.name as channel, a.display_name as author from messages m join channels c on c.id = m.channel_id join people a on a.id = m.author_id
  where ${mine} and m.needs_ack and m.created_at > now() - interval '90 days' and m.author_id <> $1 and not exists (select 1 from message_acks k where k.message_id = m.id and k.person_id = $1) and not exists (select 1 from message_withdrawals w where w.message_id = m.id) order by m.created_at limit 5`, args(p))).rows as { id: string; body: string; created_at: Date; channel_id: string; channel: string; author: string }[]);

/** Searches every conversation this person can read, and nothing else. Withdrawn messages are not found. */
export const searchMessages = (p: Principal, q: string) => inTenant(p, async ({ db }) => {
  const words = q.trim().slice(0, 200);
  if (words.length < 2) return [];
  return (await db.query(`select m.id, m.created_at, c.id as channel_id, case when c.kind = 'direct' then 'Direct message' else c.name end as channel, coalesce(a.display_name, cu.name) as author,
      ts_headline('english', m.body, websearch_to_tsquery('english', $4), 'StartSel=«,StopSel=»,MaxWords=30,MinWords=12') as snippet
    from messages m join channels c on c.id = m.channel_id left join people a on a.id = m.author_id left join client_users cu on cu.id = m.client_author_id
    where ${mine} and m.search @@ websearch_to_tsquery('english', $4) and not exists (select 1 from message_withdrawals w where w.message_id = m.id) order by m.created_at desc limit 50`, [...args(p), words])).rows as { id: string; created_at: Date; channel_id: string; channel: string; author: string; snippet: string }[];
});

/** One message this person can read, to start a record from. */
export const messageFor = (p: Principal, id: string) => inTenant(p, async ({ db }) => {
  const m = (await db.query("select m.body, m.created_at, m.channel_id, coalesce(a.display_name, 'Client') as author from messages m left join people a on a.id = m.author_id where m.id = $1 and not exists (select 1 from message_withdrawals w where w.message_id = m.id)", [id])).rows[0] as { body: string; created_at: Date; channel_id: string; author: string } | undefined;
  if (!m) throw notFoundError("That message");
  return { ...m, siteId: (await load(db, p, m.channel_id)).site_id };
});
/** People you can message: anyone who shares a site with you, and administrators. */
export const contacts = (p: Principal) => inTenant(p, async ({ db }) => (await db.query("select id, display_name as name, role from people where active and id <> $1 and ($2 or role = 'administrator' or site_ids && $3::uuid[]) order by display_name", [p.id, p.role !== "officer", p.siteIds])).rows as { id: string; name: string; role: string }[]);
/** Contracts at your sites, for contract channels. */
export const myContracts = (p: Principal) => inTenant(p, async ({ db }) => (await db.query("select id, title as name, site_id from items where kind = 'contract' and status = 'active' and ($1 or site_id = any($2::uuid[])) order by title", [p.role === "administrator", p.siteIds])).rows as { id: string; name: string; site_id: string | null }[]);

// ------------------------------------------------------------------------------------------------ Sending
const send = action(z.object({ id: z.uuid(), channelId: z.uuid(), body: z.string().trim().max(4000).default(""), files: z.array(z.uuid()).max(10).default([]), needsAck: z.boolean().default(false) }), async ({ p, db, audit }, i) => {
  const c = await load(db, p, i.channelId);
  if (!canPost(p, c)) throw refuse(c.archived_at ? "This conversation has been closed" : c.kind === "client" ? "Officers do not post in client conversations" : "Only supervisors can post announcements");
  if (!i.body && !i.files.length) throw new HttpError(400, "Write a message first", { issues: [{ path: "body", message: "Write a message first" }] });
  if (i.needsAck && (p.role === "officer" || c.kind === "direct")) throw refuse("Only supervisors can ask people to acknowledge a message");
  const body = i.body || (i.files.length === 1 ? "Sent a file" : `Sent ${i.files.length} files`);
  const kind = c.kind === "announcement" ? "announcement" : "text";
  const added = await db.query("insert into messages (id, organisation_id, channel_id, author_id, body, kind, needs_ack) values ($1, $2, $3, $4, $5, $6, $7) on conflict (id) do nothing", [i.id, p.organisationId, i.channelId, p.id, body, kind, i.needsAck]);
  if (!added.rowCount) return;
  if (i.files.length) {
    const linked = await db.query("update message_files set message_id = $1 where id = any($2::uuid[]) and channel_id = $3 and uploaded_by = $4 and message_id is null and status in ('checking', 'clean')", [i.id, i.files, i.channelId, p.id]);
    if (linked.rowCount !== i.files.length) throw new HttpError(409, "A file was not ready to send. Attach it again.");
  }
  const others = (await audience(db, c.id)).filter((x) => x !== p.id);
  if (c.kind === "direct" || c.members) await notify(db, p.organisationId, others, { title: "New message", body: p.name, href: `/messages/${c.id}` });
  else if (i.needsAck) { await notify(db, p.organisationId, others, { title: "Please read and acknowledge", body: c.name, href: `/messages/${c.id}` }); await audit("message.ack_asked", { type: "channel", id: c.id }, { message: i.id, people: others.length }); }
  else if (c.kind === "announcement") await notify(db, p.organisationId, others, { title: "New announcement", body: c.name, href: `/messages/${c.id}` });
  else if (c.kind === "thread") await notify(db, p.organisationId, others, { title: "New reply", body: c.name, href: `/messages/${c.id}` });
  if (c.kind === "client") await tellClient(db, p.organisationId, c.id, c.client_id!, c.site_id);
});
/** Client users get an email that says a message is waiting, never the message. */
async function tellClient(db: PoolClient, org: string, channel: string, client: string, site: string | null) {
  await db.query(`insert into outbox (organisation_id, channel, payload) select $1, 'email', jsonb_build_object('to', u.email, 'subject', 'You have a new message', 'text', 'Your security company has sent you a message. Sign in to your client portal to read it.', 'action', 'Read the message', 'href', '/client/messages/' || $2::text)
    from client_users u where u.client_id = $3 and u.status = 'active' and ($4::uuid is null or $4 = any(u.site_ids))`, [org, channel, client, site]);
}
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
const roleNames = ["officer", "supervisor", "controller", "administrator"] as const;
const blank = <T extends z.ZodTypeAny>(t: T) => z.preprocess((v) => (v === "" ? null : v), t.nullish());
const create = action(z.object({
  name: z.string().trim().min(2, "Give it a name").max(60), kind: z.enum(["channel", "announcement", "group", "client"]), topic: z.string().trim().max(200).default(""),
  siteId: blank(z.uuid()), contractId: blank(z.uuid()), clientId: blank(z.uuid()), roles: z.array(z.enum(roleNames)).default([]), members: z.array(z.uuid()).max(100).default([]),
}), async ({ p, db, audit }, i) => {
  if (p.role === "officer") throw refuse();
  let site = i.siteId ?? null;
  if (i.contractId) {
    const k = (await db.query("select site_id from items where id = $1 and kind = 'contract'", [i.contractId])).rows[0];
    if (!k) throw notFoundError("That contract");
    site = k.site_id;
  }
  if (site && p.role !== "administrator" && !p.siteIds.includes(site)) throw refuse("You are not assigned to that site");
  if (i.kind === "client") {
    need(p, "clients.manage");
    if (!i.clientId || !(await db.query("select 1 from items where id = $1 and kind = 'client' and status = 'active'", [i.clientId])).rowCount) throw new HttpError(400, "Choose the client", { issues: [{ path: "clientId", message: "Choose the client" }] });
  }
  if (i.kind === "group" && i.members.length < 1) throw new HttpError(400, "Add at least one person", { issues: [{ path: "members", message: "Add at least one person" }] });
  const members = i.kind === "group" ? [...new Set([p.id, ...i.members])] : null;
  if (members && (await db.query("select count(*)::int as n from people where id = any($1::uuid[]) and active", [members])).rows[0].n !== members.length) throw notFoundError("One of those people");
  const kind = i.kind === "group" ? "channel" : i.kind;
  const { rows } = await db.query("insert into channels (organisation_id, name, kind, site_id, contract_id, client_id, roles, members, topic, created_by) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id",
    [p.organisationId, i.name, kind, site, i.contractId ?? null, i.kind === "client" ? i.clientId : null, i.roles.length && !members ? i.roles : null, members, i.topic, p.id]);
  await audit("channel.created", { type: "channel", id: rows[0].id }, { name: i.name, kind: i.kind, site, roles: i.roles, members: members?.length ?? null });
  return { id: rows[0].id };
});
/** Opens the conversation about an incident or a handover, starting it the first time. */
const thread = action(z.object({ recordId: z.uuid() }), async ({ p, db, audit }, { recordId }) => {
  const r = (await db.query("select id, reference, title, type, site_id, author_id, sensitivity from records where id = $1 and (site_id is null or site_id = any($2::uuid[]) or author_id = $3)", [recordId, p.siteIds, p.id])).rows[0];
  if (!r) throw notFoundError("That record");
  if (r.sensitivity !== "standard") throw refuse("Restricted records are not discussed in chat");
  await db.query("select pg_advisory_xact_lock(hashtext($1))", [`thread${recordId}`]);
  const known = (await db.query("select id from channels where record_id = $1", [recordId])).rows[0];
  if (known) { await load(db, p, known.id); return { id: known.id }; }
  if (p.role === "officer" && r.author_id !== p.id) throw refuse("A supervisor starts the conversation about this");
  const { rows } = await db.query("insert into channels (organisation_id, name, kind, site_id, record_id, roles, also, topic, created_by) values ($1, $2, 'thread', $3, $4, $5, $6, $7, $8) returning id",
    [p.organisationId, `${r.reference}: ${r.title}`.slice(0, 120), r.site_id, recordId, staffRoles, r.author_id ? [r.author_id] : [], r.type === "handover" ? "Shift handover" : "Incident", p.id]);
  await audit("channel.created", { type: "record", id: recordId }, { thread: rows[0].id });
  return { id: rows[0].id };
});
const ack = action(z.object({ messageId: z.uuid() }), async ({ p, db, audit }, { messageId }) => {
  const m = (await db.query("select channel_id, needs_ack from messages where id = $1", [messageId])).rows[0];
  if (!m) throw notFoundError("That message");
  await load(db, p, m.channel_id);
  if (!m.needs_ack) throw new HttpError(409, "That message does not need acknowledging");
  const added = await db.query("insert into message_acks (organisation_id, message_id, person_id) values ($1, $2, $3) on conflict do nothing", [p.organisationId, messageId, p.id]);
  if (added.rowCount) await audit("message.acknowledged", { type: "channel", id: m.channel_id }, { message: messageId });
});
const remind = action(z.object({ messageId: z.uuid() }), async ({ p, db, audit }, { messageId }) => {
  if (p.role === "officer") throw refuse();
  const m = (await db.query("select channel_id, author_id from messages where id = $1 and needs_ack", [messageId])).rows[0];
  if (!m) throw notFoundError("That announcement");
  const c = await load(db, p, m.channel_id);
  const waiting = (await audience(db, c.id)).filter((x) => x !== m.author_id);
  const done = new Set((await db.query("select person_id from message_acks where message_id = $1", [messageId])).rows.map((r) => r.person_id));
  const left = waiting.filter((x) => !done.has(x));
  await notify(db, p.organisationId, left, { title: "Reminder: please read and acknowledge", body: c.name, href: `/messages/${c.id}`, now: true });
  await audit("message.ack_reminded", { type: "channel", id: c.id }, { message: messageId, people: left.length });
  return { reminded: left.length };
});
/** The person who wrote it can take it back. Everyone else sees that a message was withdrawn; the original is kept for the audit trail. */
const withdraw = action(z.object({ messageId: z.uuid() }), async ({ p, db, audit }, { messageId }) => {
  const m = (await db.query("select channel_id from messages where id = $1 and author_id = $2", [messageId, p.id])).rows[0];
  if (!m) throw notFoundError("That message");
  await load(db, p, m.channel_id);
  const added = await db.query("insert into message_withdrawals (organisation_id, message_id, by_person) values ($1, $2, $3) on conflict do nothing", [p.organisationId, messageId, p.id]);
  if (added.rowCount) await audit("message.withdrawn", { type: "channel", id: m.channel_id }, { message: messageId });
});
const archive = action(z.object({ channelId: z.uuid(), on: z.boolean() }), async ({ p, db, audit }, i) => {
  const c = await load(db, p, i.channelId);
  if (c.kind === "direct" || (p.role !== "administrator" && c.created_by !== p.id)) throw refuse("Only whoever started it, or an administrator, can close this");
  await db.query("update channels set archived_at = case when $2 then now() end where id = $1", [c.id, i.on]);
  await audit(i.on ? "channel.closed" : "channel.reopened", { type: "channel", id: c.id });
});

// ------------------------------------------------------------------------------------------------ Attachments
const fileTypes = ["image/jpeg", "image/png", "image/webp", "application/pdf", "text/plain", "video/mp4", "video/quicktime", "audio/mpeg", "audio/webm", "audio/ogg"] as const;
const fileBegin = action(z.object({ id: z.uuid(), channelId: z.uuid(), filename: z.string().trim().min(1).max(200), mime: z.enum(fileTypes, "That type of file cannot be sent in chat"), size: z.number().int().positive().max(25 * 1024 * 1024, "Files in chat can be up to 25 MB"), sha256: z.string().regex(/^[0-9a-f]{64}$/) }), async ({ p, db }, i) => {
  const c = await load(db, p, i.channelId);
  if (!canPost(p, c)) throw refuse();
  const known = (await db.query("select status, object_key from message_files where id = $1 and uploaded_by = $2", [i.id, p.id])).rows[0];
  if (known && known.status !== "uploading") return { done: true };
  const key = `chat/${p.organisationId}/${i.channelId}/${i.id}`;
  if (!known) await db.query("insert into message_files (id, organisation_id, channel_id, uploaded_by, filename, mime, size_bytes, sha256, object_key) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)", [i.id, p.organisationId, i.channelId, p.id, i.filename, i.mime, i.size, i.sha256, key]);
  return { upload: await uploadTarget(key, i.mime, i.size, `/api/files/local/${i.id}`) };
});
/** Checks the file is what was sent, files it, then has it virus checked. Until it is clean, only the sender sees it, as "being checked". */
export async function completeAttachment(p: Principal, id: string): Promise<{ status: string }> {
  const f = await inTenant(p, async ({ db }) => (await db.query("select * from message_files where id = $1 and uploaded_by = $2", [id, p.id])).rows[0]);
  if (!f) throw notFoundError("That upload");
  if (f.status !== "uploading") return { status: f.status };
  const problem = await acceptUpload(f.object_key, "documents", { sha256: f.sha256, size: Number(f.size_bytes), mime: f.mime });
  if (problem) { await inTenant(p, async ({ db }) => db.query("update message_files set status = 'failed', scan_result = $2 where id = $1", [id, problem])); throw new HttpError(409, `${problem}. Send it again.`); }
  await inTenant(p, async ({ db }) => db.query("update message_files set status = 'checking' where id = $1 and status = 'uploading'", [id]));
  const verdict = await scan("documents", f.object_key);
  const status = await inTenant(p, async ({ db, audit }) => {
    const s = await settle(db, id, verdict);
    if (s === "blocked") await audit("file.blocked", { type: "channel", id: f.channel_id }, { file: id, filename: f.filename, found: verdict?.found });
    return s;
  });
  if (status === "blocked") throw new HttpError(409, "This file was stopped by the virus check and has not been sent");
  return { status };
}
/** A file from a message, for someone who can read the conversation, once it is clean. */
export const openAttachment = (p: Principal, id: string) => inTenant(p, async ({ db, audit }) => {
  const f = (await db.query("select f.* from message_files f left join message_withdrawals w on w.message_id = f.message_id where f.id = $1 and w.message_id is null", [id])).rows[0];
  if (!f) throw notFoundError("That file");
  await load(db, p, f.channel_id);
  if (f.status !== "clean") throw new HttpError(409, f.status === "blocked" ? "This file was stopped by the virus check" : "This file is still being checked");
  if (!f.message_id && f.uploaded_by !== p.id) throw notFoundError("That file");
  await audit("file.opened", { type: "channel", id: f.channel_id }, { file: id });
  return f as { object_key: string; filename: string; mime: string };
});

// ------------------------------------------------------------------------------------------------ Compliance: metadata, holds, retention, exports, erasure
export type ChannelMeta = { id: string; kind: ChannelKind; name: string; people: string | null; site: string | null; messages: number; files: number; last_at: Date | null; created_at: Date; held: boolean; hold_reason: string | null; retention_months: number | null; archived: boolean };
/** For administrators: what exists, who is in it and how busy it is. Never what was said. */
export const messagingOverview = (p: Principal) => inTenant(p, async ({ db }) => {
  need(p, "admin.manage");
  const channels = (await db.query<ChannelMeta>(`select c.id, c.kind, case when c.kind = 'direct' then 'Direct message' else c.name end as name, s.name as site, c.hold_at is not null as held, c.hold_reason, c.retention_months, c.archived_at is not null as archived, c.created_at,
      (select string_agg(display_name, ', ' order by display_name) from people where id = any(c.members)) as people,
      (select count(*)::int from messages m where m.channel_id = c.id) as messages, (select count(*)::int from message_files f where f.channel_id = c.id and f.message_id is not null) as files, (select max(created_at) from messages m where m.channel_id = c.id) as last_at
    from channels c left join sites s on s.id = c.site_id order by last_at desc nulls last limit 500`)).rows;
  const exports = (await db.query(`select e.id, e.reason, e.status, e.created_at, e.decided_at, e.asked_by, a.display_name as asked, d.display_name as decided, coalesce(case when c.kind = 'direct' then 'Direct message' else c.name end, 'Everything written by ' || x.display_name) as what
    from message_exports e left join channels c on c.id = e.channel_id left join people x on x.id = e.person_id join people a on a.id = e.asked_by left join people d on d.id = e.decided_by order by e.created_at desc limit 50`)).rows as { id: string; reason: string; status: string; created_at: Date; decided_at: Date | null; asked_by: string; asked: string; decided: string | null; what: string }[];
  const blocked = (await db.query("select count(*)::int as n from message_files where status = 'blocked'")).rows[0].n as number;
  const waiting = (await db.query("select count(*)::int as n from message_files where status = 'checking'")).rows[0].n as number;
  return { channels, exports, blocked, waiting };
});
const hold = action(z.object({ channelId: z.uuid(), on: z.boolean(), reason: z.string().trim().max(500).default("") }), async ({ p, db, audit }, i) => {
  need(p, i.on ? "record.review" : "admin.manage");
  if (i.on && i.reason.length < 5) throw new HttpError(400, "Say why it has to be kept", { issues: [{ path: "reason", message: "Say why it has to be kept" }] });
  const c = p.role === "administrator" ? (await db.query("select id from channels where id = $1", [i.channelId])).rows[0] : await load(db, p, i.channelId);
  if (!c) throw notFoundError("That conversation");
  await db.query("update channels set hold_at = case when $2 then now() end, hold_by = case when $2 then $3::uuid end, hold_reason = case when $2 then $4 end where id = $1", [i.channelId, i.on, p.id, i.reason]);
  await audit(i.on ? "channel.held" : "channel.released", { type: "channel", id: i.channelId }, i.on ? { reason: i.reason } : {});
});
const keep = action(z.object({ channelId: z.uuid(), months: z.preprocess((v) => (v === "" || v === null ? null : Number(v)), z.number().int().min(1).max(120).nullable()) }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage");
  needRecentSignIn(p);
  const done = await db.query("update channels set retention_months = $2 where id = $1 returning id", [i.channelId, i.months]);
  if (!done.rowCount) throw notFoundError("That conversation");
  await audit("channel.retention", { type: "channel", id: i.channelId }, { months: i.months });
});
const exportAsk = action(z.object({ channelId: blank(z.uuid()), personId: blank(z.uuid()), reason: z.string().trim().min(10, "Say why, in a sentence or two").max(1000) }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage");
  needRecentSignIn(p);
  if (!i.channelId === !i.personId) throw new HttpError(400, "Choose a conversation or a person");
  const { rows } = await db.query("insert into message_exports (organisation_id, channel_id, person_id, asked_by, reason) values ($1, $2, $3, $4, $5) returning id", [p.organisationId, i.channelId ?? null, i.personId ?? null, p.id, i.reason]);
  const others = (await db.query("select id from people where active and role = 'administrator' and id <> $1", [p.id])).rows.map((r) => r.id);
  await notify(db, p.organisationId, others, { title: "An export of messages needs your approval", href: "/office/settings/messaging" });
  await audit("messages.export_asked", { type: "export", id: rows[0].id }, { channel: i.channelId, person: i.personId, reason: i.reason });
  return { id: rows[0].id, needsSecond: !others.length };
});
const exportDecide = action(z.object({ id: z.uuid(), approve: z.boolean() }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage");
  needRecentSignIn(p);
  const e = (await db.query("select * from message_exports where id = $1 and status = 'asked' for update", [i.id])).rows[0];
  if (!e) throw notFoundError("That request");
  if (e.asked_by === p.id) throw refuse("A different administrator has to approve this");
  await db.query("update message_exports set status = $2, decided_by = $3, decided_at = now() where id = $1", [i.id, i.approve ? "approved" : "refused", p.id]);
  await notify(db, p.organisationId, [e.asked_by], { title: i.approve ? "Your export of messages was approved" : "Your export of messages was refused", href: "/office/settings/messaging" });
  await audit(i.approve ? "messages.export_approved" : "messages.export_refused", { type: "export", id: i.id });
});
/** The approved export, once, for whoever asked, within a week of approval. Everything, including withdrawn messages and their originals. */
export const exportFile = (p: Principal, id: string) => inTenant(p, async ({ db, audit }) => {
  need(p, "admin.manage");
  const e = (await db.query("select e.*, a.display_name as asked, d.display_name as decided from message_exports e join people a on a.id = e.asked_by join people d on d.id = e.decided_by where e.id = $1 and e.asked_by = $2 and e.status = 'approved' and e.decided_at > now() - interval '7 days' for update of e", [id, p.id])).rows[0];
  if (!e) throw notFoundError("That export");
  const rows = (await db.query(`select m.id, m.created_at, case when c.kind = 'direct' then 'Direct message' else c.name end as channel, coalesce(a.display_name, cu.name, 'System') as author, m.kind, m.body, w.at as withdrawn_at,
      (select string_agg(f.filename || ' (' || f.status || ', sha256 ' || f.sha256 || ')', '; ') from message_files f where f.message_id = m.id) as files,
      (select count(*)::int from message_acks k where k.message_id = m.id) as acks
    from messages m join channels c on c.id = m.channel_id left join people a on a.id = m.author_id left join client_users cu on cu.id = m.client_author_id left join message_withdrawals w on w.message_id = m.id
    where ($1::uuid is null or m.channel_id = $1) and ($2::uuid is null or m.author_id = $2) order by m.created_at`, [e.channel_id, e.person_id])).rows;
  await db.query("update message_exports set status = 'downloaded', downloaded_at = now() where id = $1", [id]);
  await audit("messages.exported", { type: "export", id }, { rows: rows.length });
  return { e, rows };
});
/** A data protection erasure of everything one person wrote. Held conversations are kept and counted. */
const erase = action(z.object({ personId: z.uuid(), sure: z.boolean() }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage");
  needRecentSignIn(p);
  if (!i.sure) throw new HttpError(400, "Tick the box to say you understand this cannot be undone", { issues: [{ path: "sure", message: "Tick this to go ahead" }] });
  if (!(await db.query("select 1 from people where id = $1", [i.personId])).rowCount) throw notFoundError("That person");
  const r = (await db.query("select * from erase_person_messages($1)", [i.personId])).rows[0] as { erased: number; held: number };
  await audit("messages.erased", { type: "person", id: i.personId }, r);
  return r;
});
/** Signs someone out of every phone and browser at once, for a lost phone or a worry about their account. */
const signOutEverywhere = action(z.object({ personId: z.uuid() }), async ({ p, db, audit }, { personId }) => {
  if (personId !== p.id) need(p, "admin.manage");
  for (const t of ["sessions", "sign_in_steps", "push_subscriptions"]) await db.query(`delete from ${t} where person_id = $1`, [personId]);
  await audit("person.signed_out_everywhere", { type: "person", id: personId });
});
const quiet = action(z.object({ from: z.string().regex(/^(\d\d:\d\d)?$/).default(""), to: z.string().regex(/^(\d\d:\d\d)?$/).default("") }), async ({ p, db }, i) => {
  if (!i.from !== !i.to) throw new HttpError(400, "Give both times, or neither");
  await db.query("update people set quiet_from = $2, quiet_to = $3 where id = $1", [p.id, i.from || null, i.to || null]);
});
export const myQuiet = (p: Principal) => inTenant(p, async ({ db }) => (await db.query("select quiet_from::text as qf, quiet_to::text as qt from people where id = $1", [p.id])).rows[0] as { qf: string | null; qt: string | null });

/** When an officer asks for help, the site's team chat shows it too, unless they asked for it to be discreet. */
export async function postEmergency(db: PoolClient, org: string, siteId: string | null, text: string) {
  if (!siteId) return;
  await db.query(`insert into messages (id, organisation_id, channel_id, author_id, body, kind) select gen_random_uuid(), $1, c.id, null, $3, 'system' from channels c
    where c.site_id = $2 and c.kind = 'channel' and c.members is null and c.roles is null and c.archived_at is null`, [org, siteId, text]);
}

export const chatActions = {
  "chat.send": send, "chat.direct": direct, "chat.create": create, "chat.thread": thread, "chat.ack": ack, "chat.remind": remind, "chat.withdraw": withdraw, "chat.archive": archive,
  "chat.file": fileBegin, "chat.hold": hold, "chat.keep": keep, "chat.export_ask": exportAsk, "chat.export_decide": exportDecide, "chat.erase": erase,
  "person.sign_out_everywhere": signOutEverywhere, "me.quiet": quiet,
};

