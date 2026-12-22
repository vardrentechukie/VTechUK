/** Helpers for the mandatory authenticator enrolment screen. Kept free of React so they can be tested directly. */

/** The base32 setup key inside a Better Auth otpauth:// URI, or "" if the URI is not a usable TOTP URI. */
export function totpSecretFromUri(uri: string): string {
  try {
    const url = new URL(uri);
    if (url.protocol !== "otpauth:") return "";
    return url.searchParams.get("secret")?.trim() ?? "";
  } catch { return ""; }
}

/** Groups the key in fours so it is easier to type into an authenticator app. */
export const groupSetupKey = (key: string) => key.replace(/\s+/g, "").replace(/(.{4})/g, "$1 ").trim();

/** Only digits, at most six, as people paste codes with spaces. */
export const cleanAuthenticatorCode = (value: string) => value.replace(/\D/g, "").slice(0, 6);

/** Stages of enrolment in order. There is no stage that skips verification. */
export type EnrolmentStage = "password" | "verify" | "backup-codes";
export function enrolmentStage(input: { setupKey: string; backupCodesPending: boolean }): EnrolmentStage {
  if (input.backupCodesPending) return "backup-codes";
  return input.setupKey ? "verify" : "password";
}
