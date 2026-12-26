import "server-only";
import { sendNotification } from "web-push";
import type { Letter } from "@/domain/letter";
import { isPushService } from "@/domain/push";
import { withTenant } from "./db";
import { sendLetter } from "./mail";

async function deliver(channel: string, payload: Record<string, string>, organisation: string | null): Promise<"sent" | "gone"> {
  const base = process.env.PUBLIC_URL ?? "";
  if (channel === "email") {
    await sendLetter(payload.to, { ...(payload as unknown as Letter), link: payload.link ?? base + payload.href }, organisation);
    return "sent";
  }
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY || !process.env.VAPID_SUBJECT) throw new Error("push is not configured");
  try {
    if (!isPushService(JSON.parse(payload.subscription).endpoint)) return "gone";
    await sendNotification(JSON.parse(payload.subscription), JSON.stringify({ title: payload.title, href: payload.href }), { timeout: 15_000, urgency: "high", TTL: 3600, vapidDetails: { subject: process.env.VAPID_SUBJECT, publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY } });
    return "sent";
  } catch (error) {
    if ([404, 410].includes((error as { statusCode?: number }).statusCode ?? 0)) return "gone";
    throw error;
  }
}

/**
 * Sends waiting email and push. Each message is claimed for five minutes first and sent outside any transaction, so a slow provider holds no
 * locks and a crash means a retry, not a loss. Gives up after eight tries.
 */
export async function sendOutbox(org: string): Promise<Record<string, number>> {
  const claimed = await withTenant(org, async (db) => (await db.query(`update outbox o set attempts = attempts + 1, next_attempt_at = now() + interval '5 minutes'
    where id in (select id from outbox where status = 'queued' and next_attempt_at <= now() order by id limit 50 for update skip locked)
    returning o.id, o.channel, o.attempts, o.payload, (select s.subscription::text from push_subscriptions s where s.endpoint = o.payload->>'endpoint') as subscription,
      (select legal_name from organisations where id = o.organisation_id) as organisation`)).rows);
  let sent = 0, failed = 0;
  await Promise.all(claimed.map(async (m) => {
    let status = "sent", error: string | null = null;
    try {
      if (m.channel === "push" && !m.subscription) status = "failed";
      else if ((await deliver(m.channel, { ...m.payload, subscription: m.subscription }, m.organisation)) === "gone") { status = "failed"; error = "the device has unsubscribed"; }
    } catch (e) { error = (e as Error).message.slice(0, 300); status = m.attempts >= 8 ? "failed" : "queued"; }
    if (status === "sent") sent += 1; else failed += 1;
    // Once sent, the contents (which may include an invitation link) are cleared. Those that failed are kept for a week, so an administrator can try again.
    await withTenant(org, async (db) => {
      await db.query("update outbox set status = $2, last_error = $3, next_attempt_at = now() + make_interval(mins => least(60, power(2, attempts)::int)), payload = case when $2 = 'queued' or ($2 = 'failed' and $4 and not coalesce((payload->>'once')::boolean, false)) then payload else '{}'::jsonb end where id = $1", [m.id, status, error, error !== "the device has unsubscribed" && error !== null]);
      if (error === "the device has unsubscribed") await db.query("delete from push_subscriptions where endpoint = $1", [m.payload.endpoint]);
    });
  }));
  return { sent, failed };
}
