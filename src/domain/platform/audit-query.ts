import { z } from "zod";

/**
 * The filter for the platform audit viewer. Pure, so the server and the tests share one definition.
 * Free text is never passed to the database as a pattern: the server escapes it, and the length is capped.
 */
export const AUDIT_PAGE_SIZE = 25;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date such as 2026-12-19.").refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), "That is not a real date.");

export const auditQuery = z.object({
  organizationId: z.uuid().optional(),
  actor: z.string().trim().max(120).optional(),
  action: z.string().trim().max(120).optional(),
  from: day.optional(),
  to: day.optional(),
  page: z.number().int().min(1).max(10_000).default(1),
}).refine((value) => !value.from || !value.to || value.from <= value.to, { message: "The start date is after the end date.", path: ["from"] });
export type AuditQuery = z.infer<typeof auditQuery>;

/** Escapes the characters that act as wildcards in a PostgreSQL ILIKE pattern (and the comma/parenthesis characters PostgREST filters use). */
export const likeTerm = (term: string) => term.replace(/[\\%_]/g, (char) => `\\${char}`).replace(/[,()]/g, " ").trim();

/** Inclusive UTC day bounds: `from` at 00:00, and the start of the day after `to`. */
export function auditRange(query: Pick<AuditQuery, "from" | "to">) {
  const start = query.from ? `${query.from}T00:00:00.000Z` : null;
  const end = query.to ? new Date(Date.parse(`${query.to}T00:00:00Z`) + 864e5).toISOString() : null;
  return { start, end };
}
