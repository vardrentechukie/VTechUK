/**
 * Where to send someone after sign-in. Only a path inside the company workspace or the officer application is accepted, so a crafted link cannot
 * bounce a signed-in person to another site or to an unexpected page. Anything else returns null.
 */
export function safeCompanyNext(value: string | null | undefined): string | null {
  if (!value || value.length > 120) return null;
  return /^\/(company|officer)(\/[a-z0-9-]{1,40}){0,2}$/.test(value) ? value : null;
}
