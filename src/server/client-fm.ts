import "server-only";
import { z } from "zod";
import { rag, regimeOf, type Rag } from "@/domain/fm-laws";
import { localParts } from "@/domain/time";
import { parse, writeAudit } from "./action";
import { withClient } from "./clients";
import { notFoundError } from "./errors";
import { raiseWorkOrder } from "./fm";

export type ComplianceCell = { regime: string; label: string; law: string; state: Rag; due: string | null; certificate: string };
/**
 * The statutory compliance matrix a client sees for one of their sites: each regime, whether it is in date, and when it is next due.
 * Only when the company uses facilities management. Providers, costs and the asbestos register stay inside the company.
 */
export const clientCompliance = (siteId: string) => withClient(async (db, c) => {
  if (!c.modules.includes("fm") || !c.sites.some((s) => s.id === siteId)) return null;
  const today = localParts(new Date()).date;
  const rows = (await db.query("select regime, title, to_char(next_due_on, 'YYYY-MM-DD') as due, certificate_ref from statutory_schedules where active and site_id = $1 order by regime, next_due_on nulls first", [siteId])).rows;
  const cells: ComplianceCell[] = rows.map((r) => ({ regime: r.regime, label: r.title, law: regimeOf(r.regime)?.law ?? "", state: rag(r.due, today), due: r.due, certificate: r.certificate_ref }));
  const open = (await db.query("select reference, title, priority, status, created_at from work_orders where site_id = $1 and (status <> 'closed' or closed_at > now() - interval '30 days') and (source = 'client_portal' or priority in ('P1', 'P2')) order by created_at desc limit 20", [siteId])).rows;
  return { cells, open };
});

/** A client reports a fault at one of their sites. It becomes a P3 work order (P2 if they say it is urgent) and the supervisors are told. */
export const clientReportIssue = (input: unknown) => withClient(async (db, c) => {
  const i = parse(z.object({ siteId: z.uuid(), title: z.string().trim().min(3, "Say what the problem is").max(160), detail: z.string().trim().max(2000).default(""), urgent: z.boolean().default(false) }), input);
  if (!c.modules.includes("fm") || !c.sites.some((s) => s.id === i.siteId)) throw notFoundError("That site");
  const w = await raiseWorkOrder(db, c.org, { siteId: i.siteId, title: i.title, detail: [i.detail, `Reported by ${c.name} (${c.client}) through the client portal.`].filter(Boolean).join("\n\n"), priority: i.urgent ? "P2" : "P3", source: "client_portal", raisedByClient: c.userId });
  await writeAudit(db, c.org, null, "client.fault_reported", { type: "work_order", id: w.id }, { clientUser: c.userId });
  return { reference: w.reference };
});
