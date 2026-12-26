/** Where to go after signing in: an address on this site, or home. Browsers drop tabs and line breaks from addresses, so the result is checked, not the text. */
export function safeNext(next: string, home: string, origin: string): string {
  if (!next.startsWith("/") || !URL.canParse(next, origin)) return home;
  const u = new URL(next, origin);
  return u.origin === origin && !u.pathname.startsWith("//") ? u.pathname + u.search + u.hash : home;
}
