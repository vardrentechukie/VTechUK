import { brand } from "@/config/brand";
import { registerKinds } from "@/domain/register-kinds";
import { counts } from "@/server/me";
import { mayManage } from "@/server/registers";
import type { Principal } from "@/server/principal";
import { roleLabel } from "@/domain/access";
import { MenuToggle, NavLink, SignOut } from "./live";

export const groupTint = { People: "lavender", Compliance: "mint", Operations: "ice", Intelligence: "grey", Clients: "lilac", Payroll: "mint" } as const;
type Item = { href: string; label: string; tint: string; count?: number; also?: string };
/** Grouped by what people are doing, and only what this person can open. */
export async function Side({ p, dark }: { p: Principal; dark?: boolean }) {
  const n = await counts(p);
  const kinds = (group: string): Item[] => registerKinds.filter((k) => k.group === group && mayManage(p, k)).map((k) => ({ href: `/office/registers/${k.id}`, label: k.plural, tint: groupTint[k.group] }));
  const on = (ok: boolean, ...items: Item[]) => (ok ? items : []);
  const groups: [string, Item[]][] = [
    ["", [...on(p.can("live.read"), { href: "/control", label: "Control room", tint: "yellow" }), { href: "/office", label: "Today", tint: "yellow" }, { href: "/office/messages", label: "Messages", tint: "lavender", count: n.chat }, { href: "/office/notifications", label: "Notifications", tint: "yellow", count: n.notes }]],
    ["Operations", [{ href: "/office/records", label: "Records", tint: "peach" }, { href: "/office/shifts", label: "Shifts", tint: "ice" }, ...kinds("Operations")]],
    ["People", [{ href: "/office/people", label: "People", tint: "lavender" }, ...kinds("People")]],
    ["Compliance", kinds("Compliance")],
    ["Evidence and documents", [...on(p.can("evidence.manage") && p.has("evidence"), { href: "/office/evidence", label: "Evidence", tint: "peach" }), ...on(p.has("documents"), { href: "/office/documents", label: "Documents", tint: "lilac" }), ...on(p.can("evidence.manage") || p.can("documents.manage"), { href: "/office/sharing", label: "Sharing", tint: "lilac" })]],
    ["Intelligence", kinds("Intelligence")],
    ["Clients", kinds("Clients")],
    ["Payroll", [...on(p.can("payroll.manage") && p.has("payroll"), { href: "/office/payroll", label: "Pay runs", tint: "mint" }), ...kinds("Payroll")]],
    ["Insight", [...on(p.can("reports.read"), { href: "/office/reports", label: "Reports", tint: "yellow" }), ...on(p.can("theo.use") && p.has("theo"), { href: "/office/theo", label: "Ask Theo", tint: "lilac" })]],
    ["Administration", on(p.can("admin.manage"), { href: "/office/settings", label: "Settings", tint: "grey" }, { href: "/office/audit", label: "Audit trail", tint: "grey" })],
  ];
  return <nav className="side" aria-label="Main"><div className="top"><a href="/">
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img className="mark" src={dark ? brand.assets.wordmarkReverse : brand.assets.wordmark} alt="Vardren home" /></a><MenuToggle /></div><p className="org">{p.organisationName}</p>
    {groups.filter(([, items]) => items.length).map(([title, items]) => <div key={title}>{title && <h2>{title}</h2>}{items.map((i) => <NavLink key={i.href} {...i} />)}</div>)}
    <div className="foot"><span>{p.name}<br /><span className="muted">{roleLabel[p.role]}</span></span><div className="row"><a href="/field">Field app</a></div><SignOut /></div></nav>;
}
