/**
 * Temporary passwords that HR issues when creating or resetting an employee's sign-in.
 * Four groups of four characters from an alphabet without look-alikes (no 0/O, 1/l/I), so they can be read out or typed from a phone.
 * 16 characters from 55 symbols is about 92 bits of entropy, well beyond guessing within the expiry window and sign-in rate limits.
 */
export const TEMP_PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
export const TEMP_PASSWORD_HOURS = 72;

function randomIndex(size: number): number {
  // Rejection sampling keeps every symbol equally likely.
  const limit = 256 - (256 % size);
  const byte = new Uint8Array(1);
  for (;;) {
    globalThis.crypto.getRandomValues(byte);
    if (byte[0] < limit) return byte[0] % size;
  }
}

export function generateTemporaryPassword(): string {
  for (;;) {
    const chars = Array.from({ length: 16 }, () => TEMP_PASSWORD_ALPHABET[randomIndex(TEMP_PASSWORD_ALPHABET.length)]);
    const value = chars.join("");
    if (/[A-Z]/.test(value) && /[a-z]/.test(value) && /[0-9]/.test(value)) return value.match(/.{4}/g)!.join("-");
  }
}

/** Whether a temporary password is still usable at `now`. */
export const temporaryPasswordExpired = (expiresAt: number, now = Date.now()) => now >= expiresAt;
