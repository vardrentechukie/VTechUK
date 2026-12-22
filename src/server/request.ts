import "server-only";
import { HttpError } from "./errors";
import { principalFromSession, sessionCookie, type Principal } from "./principal";

/** Reads the session cookie from a request and returns the verified principal, or refuses with 401. */
export async function requirePrincipal(req: Request): Promise<Principal> {
  const value = readCookie(req.headers.get("cookie"), sessionCookie);
  const principal = await principalFromSession(value);
  if (!principal) throw new HttpError(401, "Sign in first");
  return principal;
}

export function readCookie(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

/** Same-origin write check: browsers send Origin on POST. Refuses cross-site form posts. */
export function assertSameOrigin(req: Request): void {
  const origin = req.headers.get("origin");
  if (origin && new URL(origin).host !== new URL(req.url).host) throw new HttpError(403, "Cross-site request refused");
}

export async function jsonBody(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new HttpError(400, "Send the form as JSON");
  }
}
