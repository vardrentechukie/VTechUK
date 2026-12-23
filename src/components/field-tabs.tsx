"use client";
import { usePathname } from "next/navigation";
const tabs = [["/field", "Today"], ["/field/patrol", "Patrols"], ["/field/report", "Reports"], ["/field/messages", "Comms"]] as const;
// Plain links: a full page load is what the service worker can answer without signal.
export function FieldTabs() {
  const path = usePathname();
  return <nav className="tabs" aria-label="Main">{tabs.map(([href, label]) => <a key={href} href={href} aria-current={path === href || (href !== "/field" && path.startsWith(href)) ? "page" : undefined}>{label}</a>)}</nav>;
}
