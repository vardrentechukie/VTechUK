/**
 * A company's own address: /<company-name>. The company comes from the address alone, never from anything the browser remembers,
 * so two companies can never share a page, a brand or a sign-in. Everything that is not a company is reserved here.
 */
import { topLevelSegments } from "../config/routes.ts";
export const reservedAddresses = new Set([
  // Every top-level area of the single-domain routing structure (see src/config/routes.ts), so no company can take one.
  ...topLevelSegments,
  "api", "auth", "client", "company", "invite", "design-system", "prototype", "statement", "contact", "platform", "console", "security", "app", "admin", "officer", "login", "signin", "sign-in",
  "modules", "signup", "sign-up", "logout", "www", "help", "support", "status", "docs", "blog", "pricing", "about", "legal", "privacy", "terms", "static", "assets", "_next", "o", "vardren",
]);
const pattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const isCompanyAddress = (value: string | null | undefined): value is string => !!value && value.length >= 2 && value.length <= 63 && pattern.test(value) && !reservedAddresses.has(value);

/** The company named by a page address: /<company> (or /<company>/...), otherwise the explicit ?org= link used by older links. */
export function companyFromLocation(pathname: string, search: string): string | null {
  const first = pathname.split("/").filter(Boolean)[0] ?? "";
  if (isCompanyAddress(first)) return first;
  const param = new URLSearchParams(search).get("org");
  return isCompanyAddress(param) ? param : null;
}
