import "server-only";
import type { PoolClient } from "pg";
import { sendNotification } from "web-push";
import { appPool, withTenant } from "./db";
import { sweepExpiries } from "./registers";
import { sweepLoneWorkers } from "./records";
import { sweepMissedShifts } from "./shifts";

type Work = (db: PoolClient, org: string) => Promise<Record<string, number>>;

async function deliver(channel: string, payload: Record<string, string>): Promise<"sent" | "gone"> {
  const base = process.env.PUBLIC_URL ?? "";
  if (channel === "email") {
    if (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM) throw new Error("email is not configured");
    const response = await fetch("https://api.resend.com/emails", { method: "POST", signal: AbortSignal.timeout(15_000), headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, to: payload.to, subject: payload.subject, text: `${payload.text}\n\n${payload.link ?? base + payload.href}\n` }) });
    if (!response.ok) throw new Error(`email provider answered ${response.status}`);
    return "sent";
  }
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY || !process.env.VAPID_SUBJECT) throw new Error("push is not configured");
  try {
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
async function sendOutbox(org: string): Promise<Record<string, number>> {
  const claimed = await withTenant(org, async (db) => (await db.query(`update outbox o set attempts = attempts + 1, next_attempt_at = now() + interval '5 minutes'
    where id in (select id from outbox where status = 'queued' and next_attempt_at <= now() order by id limit 50 for update skip locked)
    returning o.id, o.channel, o.attempts, o.payload, (select s.subscription::text from push_subscriptions s where s.endpoint = o.payload->>'endpoint') as subscription`)).rows);
  let sent = 0, failed = 0;
  await Promise.all(claimed.map(async (m) => {
    let status = "sent", error: string | null = null;
    try {
      if (m.channel === "push" && !m.subscription) status = "failed";
      else if ((await deliver(m.channel, { ...m.payload, subscription: m.subscription })) === "gone") { status = "failed"; error = "the device has unsubscribed"; }
    } catch (e) { error = (e as Error).message.slice(0, 300); status = m.attempts >= 8 ? "failed" : "queued"; }
    if (status === "sent") sent += 1; else failed += 1;
    // Once sent or given up on, the contents (which may include an invitation link) are cleared.
    await withTenant(org, async (db) => {
      await db.query("update outbox set status = $2, last_error = $3, next_attempt_at = now() + make_interval(mins => least(60, power(2, attempts)::int)), payload = case when $2 = 'queued' then payload else '{}'::jsonb end where id = $1", [m.id, status, error]);
      if (error === "the device has unsubscribed") await db.query("delete from push_subscriptions where endpoint = $1", [m.payload.endpoint]);
    });
  }));
  return { sent, failed };
}

export const jobs: Record<string, (org: string) => Promise<Record<string, number>>> = {
  /** Every minute: people's safety first, then sending what that produced. */
  minute: async (org) => {
    const work: Work = async (db) => ({ ...(await sweepLoneWorkers(db, org)), missedShifts: await sweepMissedShifts(db, org) });
    return { ...(await withTenant(org, (db) => work(db, org))), ...(await sendOutbox(org)) };
  },
  /** Every morning: expiry dates. */
  daily: (org) => withTenant(org, (db) => sweepExpiries(db, org)),
};

/** Runs a job for every active organisation. One organisation failing never stops the others, and the run is reported as failed. */
export async function runJob(name: string): Promise<{ ok: boolean; totals: Record<string, number>; failures: number }> {
  const orgs = (await appPool().query<{ id: string }>("select active_organisation_ids() as id")).rows;
  const totals: Record<string, number> = {};
  let failures = 0;
  const queue = [...orgs];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let org = queue.shift(); org; org = queue.shift()) {
      try {
        for (const [key, n] of Object.entries(await jobs[name](org.id))) totals[key] = (totals[key] ?? 0) + n;
      } catch (error) { failures += 1; console.error(`job ${name} failed for one organisation`, org.id, error); }
    }
  }));
  await appPool().query("insert into job_runs (job, ok, detail) values ($1, $2, $3)", [name, failures === 0, JSON.stringify({ organisations: orgs.length, failures, ...totals })]);
  return { ok: failures === 0, totals, failures };
}
