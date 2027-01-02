import "server-only";
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";

/** One key from Secret Manager, split into one for each use. A copy of the database alone is no help in guessing passwords or making codes. */
function key(use: string): Buffer {
  const master = process.env.AUTH_KEY ?? (process.env.NODE_ENV === "production" ? "" : "for this computer only, never in production");
  if (master.length < 32) throw new Error("AUTH_KEY is not set");
  return Buffer.from(hkdfSync("sha256", master, "vardren sign-in", use, 32));
}
export const fingerprint = (secret: string) => createHash("sha256").update(secret).digest("hex");
export const newSecret = () => randomBytes(32).toString("base64url");

// scrypt at the strength OWASP recommends for 32 MB. Three at a time at most, so a burst of sign-ins cannot use up the memory.
const strength: ScryptOptions = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 2 ** 20 };
let running = 0; const waiting: (() => void)[] = [];
async function stretch(password: string, salt: Buffer): Promise<Buffer> {
  if (running >= 3) await new Promise<void>((go) => waiting.push(go)); else running += 1;
  try {
    const peppered = createHmac("sha256", key("passwords")).update(password.normalize("NFKC")).digest();
    return await new Promise((done, fail) => scrypt(peppered, salt, 32, strength, (e, out) => (e ? fail(e) : done(out))));
  } finally { const next = waiting.shift(); if (next) next(); else running -= 1; }
}
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `s1$${salt.toString("base64url")}$${(await stretch(password, salt)).toString("base64url")}`;
}
/** Does the same work when there is nothing to compare with, so the time taken does not say whether an account exists. */
export async function samePassword(password: string, stored: string | null): Promise<boolean> {
  const [, salt, hash] = stored?.split("$") ?? [];
  const made = await stretch(password, salt ? Buffer.from(salt, "base64url") : Buffer.alloc(16));
  return Boolean(hash) && timingSafeEqual(made, Buffer.from(hash, "base64url"));
}

/** AES-256-GCM. `owner` is bound in, so a secret copied onto another account does not open. */
export function seal(text: string, owner: string): string {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key("authenticators"), iv).setAAD(Buffer.from(owner)), body = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return `g1$${Buffer.concat([iv, c.getAuthTag(), body]).toString("base64url")}`;
}
export function unseal(sealed: string, owner: string): string {
  const b = Buffer.from(sealed.slice(3), "base64url"), d = createDecipheriv("aes-256-gcm", key("authenticators"), b.subarray(0, 12)).setAAD(Buffer.from(owner));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
}

const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const tidy = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");
export const hashRecovery = (code: string) => createHmac("sha256", key("recovery codes")).update(tidy(code)).digest("hex");
export const newRecoveryCodes = () => Array.from({ length: 10 }, () => Array.from(randomBytes(12), (b) => letters[b & 31]).join("").replace(/(.{4})(?=.)/g, "$1-"));

/**
 * Whether a password is in a public list of leaked ones. Only the first five characters of its fingerprint leave Vardren, which match hundreds
 * of others. If the list cannot be reached the password is allowed, because nobody should be locked out by someone else's fault.
 */
export async function leaked(password: string, get: typeof fetch = fetch): Promise<boolean> {
  if (process.env.LEAKED_PASSWORD_CHECK !== "1") return false;
  const sha = createHash("sha1").update(password).digest("hex").toUpperCase();
  try {
    const r = await get(`https://api.pwnedpasswords.com/range/${sha.slice(0, 5)}`, { headers: { "add-padding": "true", "user-agent": "Vardren" }, signal: AbortSignal.timeout(2500) });
    return r.ok && (await r.text()).split("\n").some((l) => { const [rest, n] = l.trim().split(":"); return rest === sha.slice(5) && Number(n) > 0; });
  } catch { return false; }
}
/** A network address as a keyed hash: it can show that two acknowledgements came from the same place, but cannot be turned back into the address. */
export const hashAddress = (address: string) => createHmac("sha256", key("network addresses")).update(address.trim().toLowerCase()).digest("hex");
