import { NextResponse, type NextRequest } from "next/server";
const dev = process.env.NODE_ENV !== "production";
/** Only scripts that carry this page's own one-time code run, so anything slipped into a page does nothing. */
const policy = (nonce: string, signIn: boolean) => ["default-src 'self'", `script-src 'self' 'nonce-${nonce}'${signIn ? " https://accounts.google.com/gsi/client" : ""}${dev ? " 'unsafe-eval'" : ""}`, `style-src 'self' 'unsafe-inline'${signIn ? " https://accounts.google.com/gsi/style" : ""}`, "img-src 'self' data: blob:", "font-src 'self' data:",
  `connect-src 'self' https://storage.googleapis.com${signIn ? " https://accounts.google.com/gsi/" : ""}`, ...(signIn ? ["frame-src https://accounts.google.com/gsi/"] : []), "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "object-src 'none'"].join("; ");
/** One image, two services. The company service has no platform pages, and the platform service has nothing else. */
export function proxy(req: NextRequest) {
  const surface = process.env.SURFACE ?? "company", path = req.nextUrl.pathname, platform = path.startsWith("/platform") || path.startsWith("/api/platform");
  const shared = path === "/" || path === "/login" || path === "/login/new" || path === "/api/session" || path.startsWith("/api/session/") || path === "/api/health";
  if ((surface === "company" && platform) || (surface === "platform" && !platform && !shared)) return new NextResponse("Not found", { status: 404 });
  // Answers that are not pages set their own, stricter policy or none at all.
  if (path.startsWith("/api/")) return NextResponse.next();
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64"), csp = policy(nonce, path === "/login"), headers = new Headers(req.headers);
  headers.set("content-security-policy", csp); headers.set("x-nonce", nonce);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("content-security-policy", csp);
  return res;
}
export const config = { matcher: ["/((?!_next/|brand/|icons/|sw.js|offline.html|manifest.webmanifest|.well-known/).*)"] };
