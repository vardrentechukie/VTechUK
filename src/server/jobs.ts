import "server-only";
import { sweepScans } from "./scan";
import { chaseVetting, sweepVettingScans } from "./vetting";
import type { PoolClient } from "pg";
import { appPool, withTenant } from "./db";
import { remindIncidentActions, remindRiddor, sweepIncidentRules } from "./incidents";
import { chaseFacilities, sweepPermits } from "./fm";
import { chaseDataProtection, sweepBreaches } from "./data-protection";
import { sweepAutoApprove } from "./pay-exception";
import { reviewTwelveWeeks } from "./people";
import { remindLicences } from "./licences";
import { sendOutbox } from "./outbox";
import { sweepIntegrity } from "./packs";
import { prepareReports } from "./reports";
import { applyRetention } from "./retention";
import { sweepExpiries } from "./registers";
import { sweepLoneWorkers } from "./records";
import { remindReferences } from "./recruit";
import { extendStanding } from "./roster";
import { sweepMissedShifts, sweepPatrolRounds, sweepUnfinishedShifts } from "./shifts";

type Work = (db: PoolClient, org: string) => Promise<Record<string, number>>;

export const jobs: Record<string, (org: string) => Promise<Record<string, number>>> = {
  /** Every minute: people's safety first, then sending what that produced. */
  minute: async (org) => {
    const work: Work = async (db) => ({ ...(await sweepLoneWorkers(db, org)), missedShifts: await sweepMissedShifts(db, org), unfinishedShifts: await sweepUnfinishedShifts(db, org), missedPatrols: await sweepPatrolRounds(db, org), filesChecked: await sweepScans(db), vettingFilesChecked: await sweepVettingScans(db), incidentRules: await sweepIncidentRules(db, org), permitsOverrunning: await sweepPermits(db, org), breachAlerts: await sweepBreaches(db, org) });
    return { ...(await withTenant(org, (db) => work(db, org))), ...(await sendOutbox(org)) };
  },
  /** Every night: stored evidence against its fingerprints. */
  integrity: sweepIntegrity,
  /** Every morning: expiry dates, client reports and the next stretch of any standing rota. */
  daily: async (org) => ({ ...(await withTenant(org, async (db) => {
    // Messages that never went out can be tried again for a week. After that their contents are cleared.
    await db.query("update outbox set payload = '{}'::jsonb where status = 'failed' and created_at < now() - interval '7 days'");
    return { ...(await sweepExpiries(db, org)), reports: await prepareReports(db, org), rota: await extendStanding(db, org), licencesDue: await remindLicences(db, org), incidentActions: await remindIncidentActions(db, org), referenceReminders: await remindReferences(db, org), ...(await chaseVetting(db, org)), ...(await chaseFacilities(db, org)), riddorReminders: await remindRiddor(db, org), hoursToReview: await reviewTwelveWeeks(db, org), ...(await chaseDataProtection(db, org)), ...Object.fromEntries(Object.entries(await sweepAutoApprove(db, org)).map(([k, v]) => [`autoApprove_${k}`, v])) };
  })), /* On its own, so that a problem deleting can never undo the morning's work. */ deleted: await withTenant(org, (db) => applyRetention(db, org)) }),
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
