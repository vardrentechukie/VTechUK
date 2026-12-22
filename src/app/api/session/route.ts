import { z } from "zod";
import { HttpError, errorResponse } from "@/server/errors";
import { assertSameOrigin, jsonBody } from "@/server/request";
import { createSession, principalFromSession, sessionCookie, sessionExpiryMs } from "@/server/principal";

export const dynamic = "force-dynamic";

const body = z.object({
  idToken: z.string().min(20).max(4096).optional(),
  /** Development only: "dev:<orgId>:<subject>:<role>:<siteIds>". Refused unless AUTH_MODE=dev and not production. */
  devPrincipal: z.string().max(400).optional(),
});

/** Exchanges a freshly signed-in Identity Platform ID token for an httpOnly session cookie. */
export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const parsed = body.safeParse(await jsonBody(req));
    if (!parsed.success) throw new HttpError(400, "Sign in again");
    let cookie: string;
    if (parsed.data.devPrincipal) {
      if (process.env.AUTH_MODE !== "dev" || process.env.NODE_ENV === "production") throw new HttpError(403, "Development sign-in is off");
      cookie = parsed.data.devPrincipal;
    } else if (parsed.data.idToken) {
      cookie = await createSession(parsed.data.idToken);
    } else {
      throw new HttpError(400, "Sign in again");
    }
    const principal = await principalFromSession(cookie);
    if (!principal) throw new HttpError(403, "This account is not set up for Vardren. Ask your administrator.");
    const home = principal.role === "officer" ? "/field" : principal.role === "controller" ? "/control" : "/office";
    const response = Response.json({ home });
    response.headers.append("Set-Cookie", cookieHeader(cookie, sessionExpiryMs() / 1000));
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(req: Request) {
  assertSameOrigin(req);
  const response = Response.json({ ok: true });
  response.headers.append("Set-Cookie", cookieHeader("", 0));
  return response;
}

function cookieHeader(value: string, maxAgeSeconds: number): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${sessionCookie}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(maxAgeSeconds)}${secure}`;
}


