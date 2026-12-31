import "server-only";
import { z } from "zod";
import { parse, writeAudit } from "./action";
import { audience } from "./chat";
import { HttpError, notFoundError } from "./errors";
import { notify } from "./notify";
import { withClient } from "./clients";

/**
 * The client's side of client conversations. A client user sees only conversations opened with their own client, for their own sites, and
 * nothing else in the chat. Staff names are shown as the company's people; staff see who at the client wrote.
 */
const visible = "c.kind = 'client' and c.client_id = $1 and (c.site_id is null or c.site_id = any($2::uuid[]))";
export const clientChannels = () => withClient(async (db, u) => (await db.query(`select c.id, c.name, c.topic, s.name as site, c.archived_at is not null as archived,
    (select max(created_at) from messages m where m.channel_id = c.id) as last_at,
    (select count(*)::int from messages m where m.channel_id = c.id and m.client_author_id is distinct from $3 and m.created_at > coalesce(r.read_at, '-infinity')) as unread
  from channels c left join sites s on s.id = c.site_id left join client_channel_reads r on r.channel_id = c.id and r.client_user_id = $3 where ${visible} order by last_at desc nulls last`, [u.clientId, u.sites.map((s) => s.id), u.userId])).rows as { id: string; name: string; topic: string; site: string | null; archived: boolean; last_at: Date | null; unread: number }[]);

export const clientThread = (id: string) => withClient(async (db, u) => {
  const c = (await db.query(`select c.id, c.name, c.topic, c.archived_at from channels c where c.id = $3 and ${visible}`, [u.clientId, u.sites.map((s) => s.id), id])).rows[0];
  if (!c) return null;
  const messages = (await db.query(`select m.id, m.body, m.created_at, m.kind, m.client_author_id = $2 as mine, coalesce(cu.name, a.display_name, $3) as author, m.client_author_id is not null as from_client,
      coalesce((select json_agg(json_build_object('id', f.id, 'filename', f.filename, 'status', f.status)) from message_files f where f.message_id = m.id), '[]') as files
    from messages m left join client_users cu on cu.id = m.client_author_id left join people a on a.id = m.author_id left join message_withdrawals w on w.message_id = m.id
    where m.channel_id = $1 and w.message_id is null and m.kind <> 'system' order by m.created_at desc limit 200`, [id, u.userId, u.organisationName])).rows.reverse();
  await db.query("insert into client_channel_reads (organisation_id, channel_id, client_user_id) values ($1, $2, $3) on conflict (channel_id, client_user_id) do update set read_at = now()", [u.org, id, u.userId]);
  return { channel: c as { id: string; name: string; topic: string; archived_at: Date | null }, messages: messages as { id: string; body: string; created_at: Date; mine: boolean; author: string; from_client: boolean; files: { id: string; filename: string; status: string }[] }[], you: u.name, company: u.organisationName };
});

export const clientSend = (input: unknown) => withClient(async (db, u) => {
  const i = parse(z.object({ id: z.uuid(), channelId: z.uuid(), body: z.string().trim().min(1, "Write a message first").max(4000) }), input);
  const c = (await db.query(`select id, name, archived_at from channels c where c.id = $3 and ${visible}`, [u.clientId, u.sites.map((s) => s.id), i.channelId])).rows[0];
  if (!c) throw notFoundError("That conversation");
  if (c.archived_at) throw new HttpError(409, "This conversation has been closed");
  const added = await db.query("insert into messages (id, organisation_id, channel_id, client_author_id, body) values ($1, $2, $3, $4, $5) on conflict (id) do nothing", [i.id, u.org, c.id, u.userId, i.body]);
  if (!added.rowCount) return { ok: true };
  await notify(db, u.org, await audience(db, c.id), { title: "New message from a client", body: c.name, href: `/messages/${c.id}` });
  await writeAudit(db, u.org, null, "client.message", { type: "channel", id: c.id }, { clientUser: u.userId });
  return { ok: true };
});
/** A clean file from a conversation the client can see. */
export const clientFile = (id: string) => withClient(async (db, u) => {
  const f = (await db.query(`select f.object_key, f.filename, f.mime, f.status from message_files f join channels c on c.id = f.channel_id left join message_withdrawals w on w.message_id = f.message_id where f.id = $3 and f.message_id is not null and w.message_id is null and ${visible}`, [u.clientId, u.sites.map((s) => s.id), id])).rows[0];
  if (!f || f.status !== "clean") return null;
  await writeAudit(db, u.org, null, "client.file_opened", { type: "file", id }, { clientUser: u.userId });
  return f as { object_key: string; filename: string; mime: string };
});
