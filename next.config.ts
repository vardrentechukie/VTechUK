import type { NextConfig } from "next";
const config: NextConfig = {
  output: "standalone", poweredByHeader: false, agentRules: false,
  serverExternalPackages: ["@google-cloud/storage", "web-push", "pg"],
  headers: async () => [
    { source: "/:path*", headers: [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }, { key: "X-Content-Type-Options", value: "nosniff" }, { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" }, { key: "X-Frame-Options", value: "DENY" }, { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(self)" }] },
    // Which scripts may run is decided for each page in src/proxy.ts. File downloads set their own, stricter policy.
    // A link for choosing a password must not travel on to anywhere else.
    { source: "/login/new", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
    { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache" }] },
  ],
};
export default config;
