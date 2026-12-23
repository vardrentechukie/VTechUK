"use client";
import { usePathname } from "next/navigation";
const tabs = [["/field", "Home", "M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z"], ["/field/report", "Report", "M5 3h10l4 4v14H5zM9 12h6M9 16h6"], ["/field/patrol", "Patrol", "M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.500C5 14.800 12 21 12 21zM12 12a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z"], ["/field/messages", "Messages", "M4 4h16v12H9l-5 4z"], ["/field/me", "Me", "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 3.500-6.500 8-6.500s8 2.500 8 6.500"]] as const;
// Plain links: a full page load is what the service worker can answer without signal.
export function FieldTabs() {
  const path = usePathname();
  return <nav className="tabs" aria-label="Main">{tabs.map(([href, label, d]) => <a key={href} href={href} aria-current={path === href || (href !== "/field" && path.startsWith(href)) ? "page" : undefined}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" aria-hidden><path d={d} /></svg>{label}</a>)}</nav>;
}
