/**
 * Hostnames for tenant workspaces. Pure rules: no I/O.
 *
 * A hostname is only trusted once it has been normalised here and then matched in the tenant domain table.
 * Anything that is not plain ASCII letters, digits and hyphens is refused, so no look-alike name gets through.
 */

/** Names a company may not take as its address. Anything that could be mistaken for a Vardren service is on this list. */
export const reservedLabels: ReadonlySet<string> = new Set([
  "www", "app", "api", "auth", "admin", "console", "status", "help", "support", "docs", "mail", "static", "assets",
  "login", "signup", "invite", "client", "statement", "security", "platform", "vardren", "localhost", "root", "dev", "test",
]);

const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const tld = /^[a-z]{2,63}$/;

/**
 * Lower-cases, removes one trailing dot and any port, and refuses anything that is not a plain hostname.
 * Returns null for malformed, IP-address, IDN (non-ASCII or xn--) and userinfo or path forms.
 */
export function normalizeHost(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  let host = raw.trim().toLowerCase();
  if (!host || /[\s/\\@?#]/.test(host)) return null;
  const port = /^(.*):(\d{1,5})$/.exec(host);
  if (port) host = port[1]!;
  if (host.endsWith(".")) host = host.slice(0, -1);
  if (!host || host.length > 253 || host.includes("[") || host.includes("]") || host.includes(":")) return null;
  const labels = host.split(".");
  if (labels.length < 2) return null;
  for (const l of labels) {
    if (!label.test(l)) return null;
    if (l.startsWith("xn--")) return null; // Internationalised names are refused until a homograph check is added.
  }
  if (!tld.test(labels[labels.length - 1]!)) return null; // A numeric last label is an IP address, not a name.
  return host;
}

/** A company's address label, such as "harbour" in harbour.vardren.co.uk. */
export function validSlug(slug: string): boolean {
  return /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/.test(slug) && !slug.includes("--") && !reservedLabels.has(slug);
}

export type HostClass =
  | { kind: "invalid" }
  | { kind: "platform" }
  | { kind: "www" }
  | { kind: "reserved"; label: string }
  | { kind: "platform_subdomain"; slug: string; hostname: string }
  | { kind: "custom"; hostname: string };

/**
 * Sorts a raw Host header against the platform root (for example "vardren.co.uk").
 * Nested labels under the root ("a.b.vardren.co.uk") are invalid. Names under the root that are not
 * a single label are never treated as customer domains, because the platform owns that space.
 */
export function classifyHost(raw: string | null | undefined, root: string): HostClass {
  const host = normalizeHost(raw);
  const platformRoot = normalizeHost(root);
  if (!host || !platformRoot) return { kind: "invalid" };
  if (host === platformRoot) return { kind: "platform" };
  if (host === `www.${platformRoot}`) return { kind: "www" };
  if (host.endsWith(`.${platformRoot}`)) {
    const head = host.slice(0, -(platformRoot.length + 1));
    if (head.includes(".")) return { kind: "invalid" };
    if (reservedLabels.has(head)) return { kind: "reserved", label: head };
    if (!validSlug(head)) return { kind: "invalid" };
    return { kind: "platform_subdomain", slug: head, hostname: host };
  }
  if (host === platformRoot || host.endsWith(`.${platformRoot}`)) return { kind: "invalid" };
  return { kind: "custom", hostname: host };
}

/** Set by the proxy only. Any copy sent by a browser is removed before the request reaches the app. */
export const TENANT_HOST_HEADER = "x-vardren-tenant-host";

export type HostRoute = { action: "pass" } | { action: "tenant"; hostname: string } | { action: "reject" };

/**
 * What the proxy does with a Host header when tenant addresses are switched on.
 * - A company address under the platform root is handed on for lookup.
 * - A customer's own domain is handed on only when custom domains are switched on.
 * - A malformed or nested name under the platform root is refused outright.
 * - Everything else (the platform's own names, localhost, Cloud Run addresses) carries on as before.
 */
export function routeHost(raw: string | null | undefined, root: string, customDomains: boolean): HostRoute {
  const c = classifyHost(raw, root);
  if (c.kind === "platform_subdomain") return { action: "tenant", hostname: c.hostname };
  if (c.kind === "custom") return customDomains ? { action: "tenant", hostname: c.hostname } : { action: "pass" };
  if (c.kind === "invalid") {
    const r = normalizeHost(root), h = typeof raw === "string" ? raw.trim().toLowerCase().replace(/:\d{1,5}$/, "").replace(/\.$/, "") : "";
    return r && h.endsWith(`.${r}`) ? { action: "reject" } : { action: "pass" };
  }
  return { action: "pass" };
}
