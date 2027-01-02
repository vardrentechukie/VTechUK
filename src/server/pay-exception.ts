import "server-only";
import type { PoolClient } from "pg";
import { z } from "zod";
import { evaluateShiftAutoApproval } from "@/domain/pay-by-exception";
import { action, writeAudit } from "./action";
import { HttpError } from "./errors";
import { need } from "./principal";

/**
 * Pay by exception. On sites that ask for it, a finished shift that matches its plan is approved on its own; anything else is kept for a
 * supervisor with the reasons, so one manager can look after hundreds of officers by checking only the exceptions.
 */
export async function autoApproveShift(db: PoolClient, org: string, shiftId: string, missedLoneChecks?: number): Promise<"approved" | "exception" | "skipped"> {
  const s = (await db.query(`select h.*, st.auto_approve_shifts, st.auto_approve_tolerance_minutes, st.require_geofence_for_auto_approve, st.radius_metres, st.latitude, st.clockin_check
    from shifts h join sites st on st.id = h.site_id where h.id = $1 for update of h`, [shiftId])).rows[0];
  if (!s || s.status !== "finished" || !s.auto_approve_shifts || !s.person_id) return "skipped";
  // Clocked in within the site's radius, where the site checks location; unknown where it does not.
  const geofenceOk = s.start_distance === null || s.latitude === null ? null : Number(s.start_distance) <= Number(s.radius_metres);
  const missed = missedLoneChecks ?? (await db.query("select count(*)::int as n from records where type = 'lone_worker_check' and author_id = $1 and due_at between $2 and $3 and (resolved_at is null or resolved_at > due_at)", [s.person_id, s.started_at ?? s.starts_at, s.finished_at ?? s.ends_at])).rows[0].n;
  const incident = (await db.query("select 1 from records where type = 'incident' and author_id = $1 and occurred_at between $2 and $3 and status in ('draft', 'pending') limit 1", [s.person_id, s.started_at ?? s.starts_at, s.finished_at ?? s.ends_at])).rowCount;
  const scheduled = Math.max(0, Math.round((+s.ends_at - +s.starts_at) / 60_000) - s.break_minutes);
  const verdict = evaluateShiftAutoApproval({ startedAt: s.started_at, finishedAt: s.finished_at, scheduledMinutes: scheduled, workedMinutes: s.worked_minutes, breakMinutes: s.break_minutes, plannedBreakMinutes: s.break_minutes, overtime: s.overtime, adHoc: +s.created_at > +s.starts_at, openIncident: Boolean(incident), geofenceOk, missedLoneChecks: missed, startReview: s.start_review },
    { autoApprove: true, toleranceMinutes: s.auto_approve_tolerance_minutes, requireGeofence: s.require_geofence_for_auto_approve });
  if (verdict.autoApprove) {
    await db.query("update shifts set status = 'approved', approval_mode = 'auto_exception', auto_approved_at = now(), exception_reasons = '{}', geofence_ok = $2 where id = $1", [shiftId, geofenceOk]);
    await writeAudit(db, org, null, "shift.auto_approved", { type: "shift", id: shiftId }, { workedMinutes: s.worked_minutes, scheduledMinutes: scheduled });
    return "approved";
  }
  await db.query("update shifts set exception_reasons = $2, geofence_ok = $3 where id = $1", [shiftId, verdict.reasons, geofenceOk]);
  return "exception";
}

/** Every night, and on demand: finished shifts from the last fortnight on sites that approve automatically. */
export async function sweepAutoApprove(db: PoolClient, org: string, siteIds?: string[]): Promise<{ approved: number; exceptions: number }> {
  const ids = (await db.query("select h.id from shifts h join sites s on s.id = h.site_id where h.status = 'finished' and s.auto_approve_shifts and h.finished_at > now() - interval '14 days' and ($1::uuid[] is null or h.site_id = any($1::uuid[])) order by h.finished_at limit 2000", [siteIds ?? null])).rows;
  let approved = 0, exceptions = 0;
  for (const { id } of ids) { const r = await autoApproveShift(db, org, id); if (r === "approved") approved += 1; else if (r === "exception") exceptions += 1; }
  return { approved, exceptions };
}

const run = action(z.object({}), async ({ p, db, audit }) => {
  need(p, "workforce.manage");
  const r = await sweepAutoApprove(db, p.organisationId, p.role === "administrator" ? undefined : p.siteIds);
  await audit("shift.auto_approval_run", undefined, r);
  return r;
});
const siteRule = action(z.object({ siteId: z.uuid(), autoApprove: z.boolean().default(false), toleranceMinutes: z.coerce.number().int().min(0).max(60).default(10), requireGeofence: z.boolean().default(true) }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage");
  await db.query("update sites set auto_approve_shifts = $2, auto_approve_tolerance_minutes = $3, require_geofence_for_auto_approve = $4 where id = $1", [i.siteId, i.autoApprove, i.toleranceMinutes, i.requireGeofence]);
  await audit("site.auto_approval", { type: "site", id: i.siteId }, { on: i.autoApprove, tolerance: i.toleranceMinutes, geofence: i.requireGeofence });
});
const siteFinance = action(z.object({ siteId: z.uuid(), costCentre: z.string().trim().max(40).default(""), glAccount: z.string().trim().max(40).default(""), poNumber: z.string().trim().max(60).default(""), poLimit: z.string().trim().default(""), retainer: z.string().trim().default(""), hoursWeek: z.coerce.number().min(0).max(10000).default(0) }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage");
  const money = (v: string, label: string) => { if (!v) return null; const n = Number(v.replace(/[£,\s]/g, "")); if (!Number.isFinite(n) || n < 0 || n > 100_000_000) throw new HttpError(400, `${label} must be an amount in pounds`); return Math.round(n * 100); };
  await db.query("update sites set cost_centre = $2, gl_account = $3, po_number = $4, po_limit_pence = $5, monthly_retainer_pence = $6, contracted_hours_week = $7 where id = $1", [i.siteId, i.costCentre, i.glAccount, i.poNumber, money(i.poLimit, "The PO limit"), money(i.retainer, "The monthly fee") ?? 0, i.hoursWeek]);
  await audit("site.finance", { type: "site", id: i.siteId });
});
export const payExceptionActions = { "shift.auto_approve": run, "site.auto_approval": siteRule, "site.finance": siteFinance };
