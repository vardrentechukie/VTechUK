import { Bell, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { brand } from "@/config/brand";
import { roleLabel } from "@/domain/access";
import { registerKinds } from "@/domain/register-kinds";
import { whenText } from "@/domain/time";
import { counts } from "@/server/me";
import type { Principal } from "@/server/principal";
import { mayManage } from "@/server/registers";
import { noticeGate } from "@/server/data-protection";
import { DpGate } from "./dp-gate";
import { Parts, Rail, SideRail, SearchBox, Tabs, type Section, type Tab } from "./chrome";
import { KeepPlace } from "./keep-place";
import { SignOut } from "./live";
import { initials } from "./ui";

/** Every signed-in desktop page: a white bar with the main menu, a row with this section's pages and the search, then the page. */
export function Frame({ sections, home, name, detail, actions, children, menu, more, search, notes }: { sections: Section[]; home: string; name: string; detail: string; actions?: ReactNode; children: ReactNode; menu?: ReactNode; more?: ReactNode; search?: boolean; /** Unread notifications. Left out where there are none to have. */ notes?: number }) {
  return <div className="window"><SideRail sections={sections} home={home} /><div className="railbox no-print"><Rail sections={sections} more={more} />
    <div id="account" popover="auto" className="account"><div className="stack"><p><strong>{name}</strong><br /><span className="muted small">{detail}</span></p>{menu}<div><SignOut /></div></div></div></div>
    <div><header className="top no-print"><div className="mast"><a href={home}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="mark" src={brand.assets.wordmark} alt="Vardren home" width={122} height={26} /></a><div className="row">{notes !== undefined && <a className="bell" href="/office/notifications" aria-label={notes ? `Notifications, ${notes} new` : "Notifications"}><Bell aria-hidden />{notes > 0 && <span className="dot" aria-hidden>{notes > 99 ? "99+" : notes}</span>}</a>}{actions}<button type="button" className="me" popoverTarget="account" aria-label={`Your account: ${name}`}>{initials(name)}</button></div></div>
      <div className="sub"><Tabs sections={sections} />{search && <SearchBox />}</div></header>
      <main className="work" id="page"><KeepPlace of="page" /><Parts sections={sections} />{children}</main></div></div>;
}

/** Sections by what people are doing. Only what this person can open is listed, and a section with nothing in it does not appear. */
export async function Shell({ p, children }: { p: Principal; children: ReactNode }) {
  const gate = await noticeGate(p);
  const n = await counts(p);
  const kinds = (group: string, only?: (id: string) => boolean): Tab[] => registerKinds.filter((k) => k.group === group && k.module !== "fm" && mayManage(p, k) && (!only || only(k.id))).map((k) => ({ href: `/office/registers/${k.id}`, label: k.plural }));
  /** The paperwork on a person's passport. It sits with the passport; the rest of compliance is about sites. */
  const personal = ["right-to-work", "screening", "reference", "licence", "training", "induction"], mine = (id: string) => personal.includes(id);
  /**
   * Folds related pages into one tab. Pages are given by register kind or by address; the ones this person cannot open are dropped, and a tab
   * left with one page is just that page.
   */
  const fold = (tabs: Tab[], label: string, members: string[]): Tab[] => {
    const href = (m: string) => (m.startsWith("/") ? m : `/office/registers/${m}`), parts = members.map(href).map((h) => tabs.find((t) => t.href === h)).filter((t): t is Tab => Boolean(t));
    if (parts.length < 2) return tabs;
    const at = Math.min(...parts.map((t) => tabs.indexOf(t))), rest = tabs.filter((t) => !parts.includes(t));
    return [...rest.slice(0, at), { href: parts[0].href, label, parts: parts.map((t) => ({ href: t.href, label: t.label })) }, ...rest.slice(at)];
  };
  const folds = (tabs: Tab[], ...groups: [string, string[]][]) => groups.reduce((t, [label, members]) => fold(t, label, members), tabs);
  const on = (ok: boolean, ...tabs: Tab[]) => (ok ? tabs : []);
  const live = p.can("live.read"), records = (type: string, label: string) => ({ href: `/office/records?type=${type}`, label });
  const vetting = p.can("compliance.manage") && p.has("compliance");
  const pay = p.can("payroll.manage") && p.has("payroll"), clients = p.can("clients.manage") && p.has("clients");
  // Eight sections, nine with facilities management. Assistance calls and lone-worker checks live on the live board; reports and Theo sit with the day's work; money is one place.
  const sections: Section[] = [
    { id: "live", label: "Live", tabs: [{ href: "/office", label: "Home" }, ...on(live, { href: "/control", label: "Live board" }), { href: "/office/todo", label: "To do" }, p.can("record.review") || live ? { href: "/office/incidents", label: "Incidents" } : records("incident", "Incidents"), ...on(live, records("handover", "Handovers")), { href: "/office/records", label: "All records" }, ...on(p.can("reports.read"), { href: "/office/reports", label: "Reports" }), ...on(p.can("theo.use") && p.has("theo"), { href: "/office/theo", label: "Ask Theo" })] },
    { id: "shifts", label: "Shifts", tabs: p.can("workforce.manage") ? folds([{ href: "/office/shifts", label: "Rota" }, { href: "/office/shifts/build", label: "Add shifts" }, { href: "/office/shifts/setup", label: "Templates" }, { href: "/office/shifts/open", label: "Open and swaps" }, { href: "/office/shifts/coverage", label: "Coverage" }, { href: "/office/shifts/attendance", label: "Attendance" }, { href: "/office/shifts/problems", label: "Exceptions" }], ["Plan", ["/office/shifts/build", "/office/shifts/setup"]], ["Attendance", ["/office/shifts/attendance", "/office/shifts/problems"]]) : [{ href: "/office/shifts", label: "Shifts" }] },
    { id: "messages", label: "Messages", tabs: [{ href: "/office/messages", label: "Messages", count: n.chat }, { href: "/office/notifications", label: "Notifications", count: n.notes }] },
    // People and their workforce passports are one section: the list shows everyone's passport, the overview shows the whole workforce.
    { id: "people", label: "Workforce passport", tabs: folds([{ href: "/office/people", label: "People" }, ...on(vetting, { href: "/office/passports", label: "Overview" }, { href: "/office/readiness", label: "Working today" }, { href: "/office/licences", label: "Licence checks" }, { href: "/office/passports/templates", label: "Screening templates" }), ...kinds("Compliance", mine), ...on(p.can("workforce.manage"), { href: "/office/people/tupe", label: "TUPE transfers" }), ...kinds("People")], ["Licences", ["licence", "/office/licences"]], ["Vetting", ["right-to-work", "screening", "reference", "/office/passports/templates"]], ["Training", ["training", "induction"]], ["Leave and absence", ["leave", "absence", "availability"]]) },
    { id: "clients", label: "Finance", tabs: folds([...kinds("Clients"), ...on(clients, { href: "/office/delivery", label: "Delivery" }), ...on(clients && pay, { href: "/office/profit", label: "Profit" }), ...on(clients, { href: "/office/invoices", label: "Invoices" }), ...on(pay, { href: "/office/payroll", label: "Pay runs" }), ...kinds("Payroll"), ...on(clients, { href: "/office/client-access", label: "Client logins" })], ["Clients", ["client", "contract", "/office/client-access"]], ["Pay", ["/office/payroll", "allowance", "expense", "deduction"]]) },
    { id: "compliance", label: "Compliance", tabs: folds([...kinds("Compliance", (id) => !mine(id))], ["Sites", ["site-assurance", "protect-duty", "dpia"]]) },
    { id: "operations", label: "Operations", tabs: folds([{ href: "/office/patrols", label: "Patrol log" }, ...kinds("Operations"), ...on(p.can("ops.manage"), { href: "/office/patrol-tags", label: "Patrol tags" }, { href: "/office/forms", label: "Forms" }), ...on(p.has("documents"), { href: "/office/documents", label: "Documents" })], ["Patrols", ["/office/patrols", "patrol_round", "checkpoint", "/office/patrol-tags"]], ["Keys and property", ["key", "property"]]) },
    { id: "facilities", label: "Facilities", tabs: on(p.can("fm.manage") && p.has("fm"), { href: "/office/fm", label: "Overview" }, { href: "/office/fm?tab=work", label: "Work orders" }, { href: "/office/fm?tab=permits", label: "Permits to work" }, { href: "/office/fm?tab=ppm", label: "Statutory maintenance" }, { href: "/office/fm?tab=assets", label: "Assets" }, { href: "/office/fm?tab=contractors", label: "Contractors and RAMS" }, { href: "/office/fm?tab=water", label: "Water hygiene" }, { href: "/office/fm?tab=asbestos", label: "Asbestos" }, { href: "/office/fm?tab=fgas", label: "F-Gas" }, { href: "/office/registers/coshh", label: "COSHH" }, { href: "/office/registers/golden-thread", label: "Golden thread" }) },
    { id: "intelligence", label: "Evidence", tabs: folds([...on(p.can("evidence.manage") && p.has("evidence"), { href: "/office/evidence", label: "Evidence" }), ...on(p.can("evidence.manage") || p.can("documents.manage"), { href: "/office/sharing", label: "Sharing" }), ...kinds("Intelligence")], ["Intelligence", ["subject", "vehicle", "exclusion"]]) },
    { id: "settings", label: "Settings", tabs: folds([...on(p.can("admin.manage"), { href: "/office/settings", label: "Settings" }, { href: "/office/incidents/types", label: "Incident types" }, { href: "/office/incidents/rules", label: "Incident rules" }, { href: "/office/settings/messaging", label: "Messaging" }, { href: "/office/setup", label: "Get started" }, { href: "/office/audit", label: "Audit trail" }), ...on(p.can("admin.manage") || p.can("compliance.manage") || p.can("ops.manage"), { href: "/office/settings/data-protection", label: "Data protection" })], ["Incidents", ["/office/incidents/types", "/office/incidents/rules"]]) },
  ];
  return <Frame sections={sections.filter((s) => s.tabs.length)} home="/" search notes={n.notes} name={p.name} detail={`${roleLabel[p.role]}, ${p.organisationName}`} menu={<><a href="/office/security">Your sign-in</a><a href="/notice">Data protection notice</a><a href="/field">Open the field app</a><a href="/office/help">Help</a></>} more={live && <a className="btn soft" href="/office/records/new?type=handover">Shift handover</a>}
    actions={<>{live && <a className="btn onbar wideonly" href="/office/records/new?type=handover">Shift handover</a>}<a className="btn yellow" href="/office/records/new?type=incident"><Plus size={17} aria-hidden />Log incident</a></>}>{p.passwordDue && <p className="note warnbox reminder no-print" role="status"><strong>You are using a temporary password.</strong> It stops working {whenText(p.passwordDue)}. <a href="/office/password">Choose your own</a></p>}{children}{gate && <DpGate notice={gate} to="person" dpiaHref="/notice#dpia" />}</Frame>;
}
