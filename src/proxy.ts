import { NextResponse, type NextRequest } from "next/server";
import { routeHost, TENANT_HOST_HEADER } from "@/domain/tenant-host";
/** One image, two services. The company service has no platform pages, and the platform service has nothing else. */
export function proxy(req: NextRequest) {
  const surface = process.env.SURFACE ?? "company", path = req.nextUrl.pathname, platform = path.startsWith("/platform") || path.startsWith("/api/platform");
  const shared = path === "/" || path === "/login" || path === "/login/new" || path === "/api/session" || path.startsWith("/api/session/") || path === "/api/health";
  if ((surface === "company" && platform) || (surface === "platform" && !platform && !shared)) return new NextResponse("Not found", { status: 404 });
  // The tenant header is only ever set here. A copy sent by a browser is dropped, whether or not tenant addresses are on.
  const headers = new Headers(req.headers);
  headers.delete(TENANT_HOST_HEADER);
  if (process.env.TENANT_HOSTS === "1" && surface !== "platform") {
    const r = routeHost(req.headers.get("host"), process.env.PLATFORM_ROOT_DOMAIN ?? "vardren.co.uk", process.env.TENANT_CUSTOM_DOMAINS === "1");
    if (r.action === "reject") return new NextResponse("Not found", { status: 404 });
    if (r.action === "tenant") {
      if (platform) return new NextResponse("Not found", { status: 404 });
      headers.set(TENANT_HOST_HEADER, r.hostname);
    }
  }
  const res = NextResponse.next({ request: { headers } });
  // A company's own address is a sign-in and a workspace, never a page for search engines.
  if (headers.has(TENANT_HOST_HEADER)) res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}
export const config = { matcher: ["/((?!_next/|brand/|icons/|sw.js|offline.html|manifest.webmanifest).*)"] };
