"use client";
import { BarChart3, BookOpen, Building2, CalendarRange, Eye, FileText, Menu, MessageCircle, PoundSterling, Settings, ShieldCheck, Sparkles, Target, Users } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useId, type ReactNode } from "react";

const icons = { live: Target, people: Users, shifts: CalendarRange, operations: BookOpen, compliance: ShieldCheck, messages: MessageCircle, documents: FileText, intelligence: Eye, clients: Building2, payroll: PoundSterling, reports: BarChart3, settings: Settings };
export type Tab = { href: string; label: string; count?: number };
export type Section = { id: keyof typeof icons; label: string; tabs: Tab[] };

/** The tab for the page being shown: an exact match with its query first, then the closest parent address. */
function useHere(sections: readonly Section[]): { section?: Section; tab?: Tab } {
  const path = usePathname(), types = useSearchParams().getAll("type"), type = types.length === 1 ? types[0] : null;
  let best: { section?: Section; tab?: Tab; score: number } = { score: 0 };
  for (const section of sections) for (const tab of section.tabs) {
    const [base, query] = tab.href.split("?");
    const same = path === base, within = base !== "/office" && base !== "/platform" && path.startsWith(`${base}/`);
    if (!same && !within) continue;
    if (query && query !== `type=${type}`) continue;
    const score = base.length + (same ? 1 : 0) + (query ? 2 : 0);
    if (score > best.score) best = { section, tab, score };
  }
  return best;
}
/** The sections used most come first. A phone shows four and a computer six; the rest are behind More. */
const first = ["live", "shifts", "messages", "people"];
export function Rail({ sections, more }: { sections: readonly Section[]; /** Shown under the rest of the menu. */ more?: ReactNode }) {
  const { section } = useHere(sections);
  const all = [...first.flatMap((id) => sections.filter((s) => s.id === id)), ...sections.filter((s) => !first.includes(s.id))], rest = all.slice(4), news = (s: Section) => s.tabs.reduce((sum, t) => sum + (t.count ?? 0), 0);
  const link = (s: Section, cls?: string) => { const Icon = icons[s.id], n = news(s); return <a key={s.id} className={cls} href={s.tabs[0].href} aria-label={n ? `${s.label}, ${n} new` : s.label} aria-current={section?.id === s.id ? "true" : undefined}><span className="icon"><Icon aria-hidden />{n > 0 && <span className="dot" aria-hidden>{n > 99 ? "99+" : n}</span>}</span><span className="name" aria-hidden>{s.label}</span></a>; };
  const hidden = (from: number) => all.slice(from).some((s) => s.id === section?.id);
  return <><nav className="rail" aria-label="Main">{all.slice(0, 6).map((s, i) => link(s, i > 3 ? "fifth" : undefined))}
    {(rest.length > 0 || more) && <button type="button" className={`more ${all.length > 6 ? "" : "narrow"}`} popoverTarget="more" aria-current={hidden(6) ? "true" : hidden(4) ? "step" : undefined}><span className="icon"><Menu aria-hidden /></span><span className="name">More</span></button>}</nav>
    <div id="more" popover="auto" className="sheetmenu">{rest.length > 0 && <nav aria-label="More">{rest.map((s, i) => link(s, i < 2 ? "fifth" : undefined))}</nav>}{more}</div></>;
}
export function Tabs({ sections }: { sections: readonly Section[] }) {
  const { section, tab } = useHere(sections);
  if (!section) return null;
  return <nav className="pills" aria-label={section.label}>{section.tabs.map((t) => <a key={t.href} href={t.href} aria-current={t === tab ? "page" : undefined}>{t.label}{!!t.count && <span className="count">{t.count}</span>}</a>)}</nav>;
}
/** Always in the same place. It looks through every record this person may read. */
export function SearchBox() {
  const q = useSearchParams().get("q") ?? "", here = ["/office/records", "/office"].includes(usePathname()), id = useId();
  return <form className="find" action="/office/records" role="search"><Sparkles aria-hidden /><label className="sr" htmlFor={id}>Search records</label><input key={here ? q : ""} id={id} type="search" name="q" defaultValue={here ? q : ""} placeholder="Search people, sites, words or a reference" /><button>Search</button></form>;
}
