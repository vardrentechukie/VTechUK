/** Two-step sign-in coverage for a company: counts only, never names. */
export type Coverage = { percent: number; level: "complete" | "partial" | "none" | "empty" };

export function mfaCoverage(active: number, withMfa: number): Coverage {
  if (active <= 0) return { percent: 0, level: "empty" };
  const clamped = Math.max(0, Math.min(withMfa, active));
  const percent = Math.floor((clamped * 100) / active);
  return { percent, level: clamped === active ? "complete" : clamped === 0 ? "none" : "partial" };
}

/** A support access reason must say something real: at least 10 characters once trimmed, and not only repeated characters. */
export const SUPPORT_REASON_MIN = 10;
export const validSupportReason = (reason: string) => {
  const text = reason.trim();
  return text.length >= SUPPORT_REASON_MIN && text.length <= 200 && new Set(text.toLowerCase().replace(/\s/g, "")).size >= 4;
};
