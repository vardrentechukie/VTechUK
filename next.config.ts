import type { NextConfig } from "next";
const dev = process.env.NODE_ENV !== "production";
// Next.js puts small inline scripts in each page, so scripts need 'unsafe-inline'. Everything else is limited to this site and Google's storage.
const csp = ["default-src 'self'", `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`, "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self' data:",
  `connect-src 'self' https://storage.googleapis.com`, "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "object-src 'none'"].join("; ");
// The sign-in page alone may load Google's button.
const signIn = csp.replace("script-src 'self'", "script-src 'self' https://accounts.google.com/gsi/client").replace("style-src 'self'", "style-src 'self' https://accounts.google.com/gsi/style").replace("connect-src 'self'", "connect-src 'self' https://accounts.google.com/gsi/") + "; frame-src https://accounts.google.com/gsi/";
const config: NextConfig = {
  // Development only: lets company addresses such as harbour.vardren.test or harbour.localhost load the development scripts.
  allowedDevOrigins: ["*.vardren.test", "*.localhost"],
  output: "standalone", poweredByHeader: false, agentRules: false,
  serverExternalPackages: ["@google-cloud/storage", "web-push", "pg"],
  headers: async () => [
    { source: "/:path*", headers: [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }, { key: "X-Content-Type-Options", value: "nosniff" }, { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" }, { key: "X-Frame-Options", value: "DENY" }, { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(self)" }] },
    // File downloads set their own, stricter policy.
    { source: "/((?!api/files/).*)", headers: [{ key: "Content-Security-Policy", value: csp }] },
    { source: "/login", headers: [{ key: "Content-Security-Policy", value: signIn }] },
    // A link for choosing a password must not travel on to anywhere else.
    { source: "/login/new", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
    { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache" }] },
  ],
};
export default config;
