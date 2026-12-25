import { licenceDigits } from "./staff-import.ts";

/**
 * The SIA gives no automatic feed of licence statuses to anyone, so Vardren never reads its register by itself. What it does give every business is a free
 * Licence Status Checker that shows a whole team in one list. This reads that list once someone has copied it.
 */
export const siaRegister = "https://rolh.services.sia.homeoffice.gov.uk/";
export const siaBusiness = "https://www.gov.uk/guidance/use-our-business-services";
export type Reading = { number: string; result: "active" | "not-active" | null };
/** A result is taken only where a line, or the lines up to the next number, hold one clear status. Anything else is left for a person to look at. */
export function readChecks(text: string): Reading[] {
  const found = [...text.matchAll(/(?<!\d)\d{4}[ \u00A0-]?\d{4}[ \u00A0-]?\d{4}[ \u00A0-]?\d{4}(?!\d)/g)], out = new Map<string, Reading>();
  found.forEach((m, i) => {
    const number = licenceDigits(m[0].replace(/\u00A0/g, "")), lineStart = text.lastIndexOf("\n", m.index) + 1, before = found[i - 1], from = Math.max(lineStart, before ? before.index + before[0].length : 0);
    const next = found[i + 1], end = next ? Math.min(next.index, Math.max(text.lastIndexOf("\n", next.index), m.index + m[0].length)) : text.length, words = text.slice(from, end);
    const bad = /\b(?:in-?active|not active|no longer active|expired|revoked|suspended|cancell?ed|surrendered|refused|withdrawn|lapsed|invalid|not found|no record)\b/i.test(words), good = /(?<!in-?|not |no longer )\bactive\b/i.test(words);
    const result = good === bad ? null : good ? "active" : "not-active", old = out.get(number);
    out.set(number, { number, result: old && old.result !== result ? null : result });
  });
  return [...out.values()];
}
export const recheckChoices = [7, 14, 30, 60, 90] as const;
export const recheckDays = (settings: Record<string, unknown>) => Number(settings.licenceCheckDays ?? 30);
