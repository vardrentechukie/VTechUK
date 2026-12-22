/**
 * Patrol rules: which checkpoint a scanned code belongs to, how scans are recorded and how a patrol ends.
 * Pure functions shared by the server and the tests.
 */

export type Checkpoint = { id: string; name: string; route: string; order: number; method: string; code: string | null };
export type Scan = { checkpointId: string; checkpoint: string; method: string; at: string; lat?: number; lng?: number; accuracy?: number };

/** Normalise a scanned or typed code: case, spaces and common URL wrapping do not matter. */
export function normaliseCode(raw: string): string {
  let value = raw.trim();
  try { const url = new URL(value); value = url.searchParams.get("c") ?? url.searchParams.get("code") ?? url.pathname.split("/").filter(Boolean).pop() ?? value; } catch { /* not a URL */ }
  return value.replace(/\s+/g, "").toUpperCase();
}

/** Checkpoints on a route in walking order. A route matches by its reference or its name, ignoring case. */
export function routeCheckpoints(all: Checkpoint[], route: { reference: string; name: string }): Checkpoint[] {
  const keys = new Set([route.reference.toLowerCase(), route.name.toLowerCase()]);
  return all.filter((cp) => keys.has(cp.route.trim().toLowerCase())).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

export type ScanResult = { ok: true; checkpoint: Checkpoint } | { ok: false; reason: "unknown" | "duplicate" | "other-route" };

/** Match a scanned code to a checkpoint on this route. Manual confirmation is matched by checkpoint id instead of a code. */
export function matchScan(code: string, route: Checkpoint[], everywhere: Checkpoint[], done: Scan[]): ScanResult {
  const wanted = normaliseCode(code);
  if (!wanted) return { ok: false, reason: "unknown" };
  const hit = route.find((cp) => cp.code && normaliseCode(cp.code) === wanted);
  if (!hit) return { ok: false, reason: everywhere.some((cp) => cp.code && normaliseCode(cp.code) === wanted) ? "other-route" : "unknown" };
  if (done.some((scan) => scan.checkpointId === hit.id)) return { ok: false, reason: "duplicate" };
  return { ok: true, checkpoint: hit };
}

/** The human-readable scan log kept on the patrol record (one line per scan). */
export const scanLine = (scan: Scan) => `${scan.checkpoint} | ${scan.method} | ${scan.at}${scan.lat !== undefined && scan.lng !== undefined ? ` | ${scan.lat.toFixed(5)},${scan.lng.toFixed(5)}${scan.accuracy ? ` ±${Math.round(scan.accuracy)}m` : ""}` : ""}`;

/** The status a patrol should finish in, and how many checkpoints were missed. */
export function finishOutcome(route: Checkpoint[], done: Scan[]): { status: "completed" | "exceptions"; missed: Checkpoint[] } {
  const seen = new Set(done.map((scan) => scan.checkpointId));
  const missed = route.filter((cp) => !seen.has(cp.id));
  return { status: missed.length ? "exceptions" : "completed", missed };
}
