import { createHmac, timingSafeEqual } from "node:crypto";
/** Authenticator codes: RFC 6238 with the settings every app supports (SHA-1, six digits, 30 seconds). */
const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function toBase32(bytes: Uint8Array): string {
  let bits = 0, value = 0, out = "";
  for (const b of bytes) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += letters[(value >>> (bits - 5)) & 31]; bits -= 5; } value &= (1 << bits) - 1; }
  return bits ? out + letters[(value << (5 - bits)) & 31] : out;
}
export function fromBase32(text: string): Buffer {
  let bits = 0, value = 0; const out: number[] = [];
  for (const c of text.toUpperCase().replace(/[^A-Z2-7]/g, "")) { value = (value << 5) | letters.indexOf(c); bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } value &= (1 << bits) - 1; }
  return Buffer.from(out);
}
export const slotAt = (ms: number) => Math.floor(ms / 30_000);
export function codeFor(secret: Uint8Array, slot: number): string {
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(slot));
  const h = createHmac("sha1", secret).update(counter).digest(), at = h[h.length - 1] & 15;
  return String((h.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
/** Which 30 seconds a code belongs to, or null. One step either side allows for a clock that is slightly out. Nothing at or before `after` counts, so a code works once. */
export function slotOf(secret: Uint8Array, code: string, now: number, after = 0): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  let found: number | null = null;
  for (const slot of [slotAt(now) - 1, slotAt(now), slotAt(now) + 1]) if (timingSafeEqual(Buffer.from(codeFor(secret, slot)), Buffer.from(code)) && slot > after) found = slot;
  return found;
}
export const setupAddress = (secret: string, account: string) => `otpauth://totp/${encodeURIComponent(`Vardren:${account}`)}?secret=${secret}&issuer=Vardren&algorithm=SHA1&digits=6&period=30`;
