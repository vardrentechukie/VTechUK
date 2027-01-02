"use client";
import { FileText, House, IdCard, MessageCircle, Route } from "lucide-react";
import { usePathname } from "next/navigation";
const all = [["/field", "Today", House], ["/field/patrol", "Patrols", Route], ["/field/report", "Reports", FileText], ["/field/passport", "Passport", IdCard], ["/field/messages", "Comms", MessageCircle]] as const;
// Plain links: a full page load is what the service worker can answer without signal.
/** The passport tab shows only where the company keeps workforce passports. */
export function FieldTabs({ passport = false }: { passport?: boolean }) {
  const path = usePathname(), tabs = all.filter(([href]) => passport || href !== "/field/passport");
  return <nav className="tabs" aria-label="Main">{tabs.map(([href, label, Icon]) => <a key={href} href={href} aria-current={path === href || (href !== "/field" && path.startsWith(href)) ? "page" : undefined}><span className="icon"><Icon aria-hidden /></span><span className="tablabel">{label}</span></a>)}</nav>;
}
