import { NextResponse, type NextRequest } from "next/server";
/** One image, two services. The company service has no platform pages, and the platform service has nothing else. */
export function proxy(req: NextRequest) {
  const surface = process.env.SURFACE ?? "company", path = req.nextUrl.pathname, platform = path.startsWith("/platform") || path.startsWith("/api/platform");
  const shared = path === "/" || path === "/login" || path === "/login/new" || path === "/api/session" || path.startsWith("/api/session/") || path === "/api/health";
  if ((surface === "company" && platform) || (surface === "platform" && !platform && !shared)) return new NextResponse("Not found", { status: 404 });
  return NextResponse.next();
}
export const config = { matcher: ["/((?!_next/|brand/|icons/|sw.js|offline.html|manifest.webmanifest).*)"] };
