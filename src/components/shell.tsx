import { Bell, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { brand } from "@/config/brand";
import { roleLabel } from "@/domain/access";
import { registerKinds } from "@/domain/register-kinds";
import { whenText } from "@/domain/time";
import { counts } from "@/server/me";
import type { Principal } from "@/server/principal";
import { mayManage } from "@/server/registers";
import { Rail, SearchBox, Tabs, type Section, type Tab } from "./chrome";
import { KeepPlace } from "./keep-place";
import { SignOut } from "./live";
import { initials } from "./ui";

/** Every signed-in desktop page: a white bar with the main menu, a row with this section's pages and the search, then the page. */
export function Frame({ sections, home, name, detail, actions, children, menu, more, search, notes }: { sections: Section[]; home: string; name: string; detail: string; actions?: ReactNode; children: ReactNode; menu?: ReactNode; more?: ReactNode; search?: boolean; /** Unread notifications. Left out where there are none to have. */ notes?: number }) {
  return <div className="window"><div className="railbox no-print"><Rail sections={sections} more={more} />
    <div id="account" popover="auto" className="account"><div className="stack"><p><strong>{name}</strong><br /><span className="muted small">{detail}</span></p>{menu}<div><SignOut /></div></div></div></div>
    <div><header className="top no-print"><div className="mast"><a href={home}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="mark" src={brand.assets.wordmark} alt="Vardren home" width={122} height={26} /></a><div className="row">{notes !== undefined && <a className="bell" href="/office/notifications" aria-label={notes ? `Notifications, ${notes} new` : "Notifications"}><Bell aria-hidden />{notes > 0 && <span className="dot" aria-hidden>{notes > 99 ? "99+" : notes}</span>}</a>}{actions}<button type="button" className="me" popoverTarget="account" aria-label={`Your account: ${name}`}>{initials(name)}</button></div></div>
      <div className="sub"><Tabs sections={sections} />{search && <SearchBox />}</div></header>
      <main className="work" id="page"><KeepPlace of="page" />{children}</main></div></div>;
}

/** Sections by what people are doing. Only what this person can open is listed, and a section with nothing in it does not appear. */
export async function Shell({ p, children }: { p: Principal; children: ReactNode }) {
  const n = await counts(p);
  const kinds = (group: string): Tab[] => registerKinds.filter((k) => k.group === group && mayManage(p, k)).map((k) => ({ href: `/office/registers/${k.id}`, label: k.plural }));
  const on = (ok: boolean, ...tabs: Tab[]) => (ok ? tabs : []);
  const live = p.can("live.read"), records = (type: string, label: string) => ({ href: `/office/records?type=${type}`, label });
  const sections: Section[] = [
    { id: "live", label: "Live", tabs: [{ href: "/office", label: "Home" }, ...on(live, { href: "/control", label: "Live board" }), { href: "/office/todo", label: "To do" }, p.can("record.review") || live ? { href: "/office/incidents", label: "Incidents" } : records("incident", "Incidents"), records("assistance_request", "Assistance"), records("lone_worker_check", "Lone worker"), ...on(live, records("handover", "Handovers")), { href: "/office/records", label: "All records" }] },
    { id: "people", label: "People", tabs: [{ href: "/office/people", label: "People" }, ...kinds("People")] },
    { id: "shifts", label: "Shifts", tabs: p.can("workforce.manage") ? [{ href: "/office/shifts", label: "Rota" }, { href: "/office/shifts/build", label: "Add shifts" }, { href: "/office/shifts/open", label: "Open shifts and swaps" }, { href: "/office/shifts/coverage", label: "Coverage" }, { href: "/office/shifts/attendance", label: "Attendance" }, { href: "/office/shifts/problems", label: "Exceptions" }, { href: "/office/shifts/setup", label: "Templates" }] : [{ href: "/office/shifts", label: "Shifts" }] },
    { id: "operations", label: "Operations", tabs: [...kinds("Operations"), ...on(p.can("ops.manage"), { href: "/office/patrol-tags", label: "Patrol tags" })] },
    { id: "compliance", label: "Compliance", tabs: [...on(p.can("compliance.manage") && p.has("compliance"), { href: "/office/readiness", label: "Readiness" }, { href: "/office/licences", label: "Licence checks" }), ...kinds("Compliance")] },
    { id: "messages", label: "Messages", tabs: [{ href: "/office/messages", label: "Messages", count: n.chat }, { href: "/office/notifications", label: "Notifications", count: n.notes }] },
    { id: "documents", label: "Evidence and documents", tabs: [...on(p.has("documents"), { href: "/office/documents", label: "Documents" }), ...on(p.can("evidence.manage") && p.has("evidence"), { href: "/office/evidence", label: "Evidence" }), ...on(p.can("evidence.manage") || p.can("documents.manage"), { href: "/office/sharing", label: "Sharing" })] },
    { id: "intelligence", label: "Intelligence", tabs: kinds("Intelligence") },
    { id: "clients", label: "Clients", tabs: [...kinds("Clients"), ...on(p.can("clients.manage") && p.has("clients"), { href: "/office/delivery", label: "Delivery" }, ...on(p.can("payroll.manage") && p.has("payroll"), { href: "/office/profit", label: "Profit" }), { href: "/office/invoices", label: "Invoices" }, { href: "/office/client-access", label: "Client logins" })] },
    { id: "payroll", label: "Payroll", tabs: [...on(p.can("payroll.manage") && p.has("payroll"), { href: "/office/payroll", label: "Pay runs" }), ...kinds("Payroll")] },
    { id: "reports", label: "Reports", tabs: [...on(p.can("reports.read"), { href: "/office/reports", label: "Reports" }), ...on(p.can("theo.use") && p.has("theo"), { href: "/office/theo", label: "Ask Theo" })] },
    { id: "settings", label: "Settings", tabs: on(p.can("admin.manage"), { href: "/office/settings", label: "Settings" }, { href: "/office/incidents/types", label: "Incident types" }, { href: "/office/incidents/rules", label: "Incident rules" }, { href: "/office/setup", label: "Get started" }, { href: "/office/audit", label: "Audit trail" }) },
  ];
  return <Frame sections={sections.filter((s) => s.tabs.length)} home="/" search notes={n.notes} name={p.name} detail={`${roleLabel[p.role]}, ${p.organisationName}`} menu={<><a href="/office/security">Your sign-in</a><a href="/field">Open the field app</a><a href="/office/help">Help</a></>} more={live && <a className="btn soft" href="/office/records/new?type=handover">Shift handover</a>}
    actions={<>{live && <a className="btn onbar wideonly" href="/office/records/new?type=handover">Shift handover</a>}<a className="btn yellow" href="/office/records/new?type=incident"><Plus size={17} aria-hidden />Log incident</a></>}>{p.passwordDue && <p className="note warnbox reminder no-print" role="status"><strong>You are using a temporary password.</strong> It stops working {whenText(p.passwordDue)}. <a href="/office/password">Choose your own</a></p>}{children}</Frame>;
}
