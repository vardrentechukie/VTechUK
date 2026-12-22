import type { TheoLimits } from "./config";

/** A company's own limits, set in the Platform Console. null means "use the server-wide limit". */
export type OrgLimitOverride = { tokensPerDay: number | null; costMicrosPerDay: number | null };

/**
 * The limits that apply to one company. An override can only tighten the server-wide limits, never raise them.
 * A server-wide cost cap of 0 means "no cap", so a company cap then applies on its own.
 */
export function applyOrgOverride(limits: TheoLimits, override: OrgLimitOverride | null): TheoLimits {
  if (!override) return limits;
  const tokens = override.tokensPerDay && override.tokensPerDay > 0 ? Math.min(limits.tokensPerOrgPerDay, override.tokensPerDay) : limits.tokensPerOrgPerDay;
  const own = override.costMicrosPerDay && override.costMicrosPerDay > 0 ? override.costMicrosPerDay : 0;
  const cost = own === 0 ? limits.costMicrosPerOrgPerDay : limits.costMicrosPerOrgPerDay === 0 ? own : Math.min(limits.costMicrosPerOrgPerDay, own);
  return { ...limits, tokensPerOrgPerDay: tokens, costMicrosPerOrgPerDay: cost };
}

/** "12", "12.5" or "12.50" pounds to millionths of a pound, with no floating point. Returns null for anything else. */
export function poundsToMicros(text: string): number | null {
  const match = /^\s*£?\s*(\d{1,6})(?:\.(\d{1,2}))?\s*$/.exec(text);
  if (!match) return null;
  return Number(match[1]) * 1_000_000 + Number((match[2] ?? "").padEnd(2, "0")) * 10_000;
}

/** Millionths of a pound shown as pounds and pence, rounded up to the next penny so spend is never understated. */
export function formatMicros(micros: number): string {
  const pence = Math.ceil(Number(micros) / 10_000);
  return `£${Math.floor(pence / 100).toLocaleString("en-GB")}.${String(pence % 100).padStart(2, "0")}`;
}
