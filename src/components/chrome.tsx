"use client";
import { BarChart3, BookOpen, Building2, CalendarRange, Eye, FileText, Menu, MessageCircle, PoundSterling, Settings, ShieldCheck, Target, Users } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";

const icons = { live: Target, people: Users, shifts: CalendarRange, operations: BookOpen, compliance: ShieldCheck, messages: MessageCircle, documents: FileText, intelligence: Eye, clients: Building2, payroll: PoundSterling, reports: BarChart3, settings: Settings };
export type Tab = { href: string; label: string; count?: number };
export type Section = { id: keyof typeof icons; label: string; tabs: Tab[] };

/** The tab for the page being shown: an exact match with its query first, then the closest parent address. */
function useHere(sections: readonly Section[]): { section?: Section; tab?: Tab } {
  const path = usePathname(), type = useSearchParams().get("type");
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
/** On a phone the bar holds four sections and a More button, so the ones used most on the move come first. */
const first = ["live", "shifts", "messages", "people"];
export function Rail({ sections, children, more }: { sections: readonly Section[]; children: ReactNode; /** Shown under the rest of the menu on a phone. */ more?: ReactNode }) {
  const { section } = useHere(sections);
  const main = [...first.filter((id) => sections.some((s) => s.id === id)), ...sections.map((s) => s.id).filter((id) => !first.includes(id))].slice(0, 4);
  const rest = sections.filter((s) => !main.includes(s.id)), news = (s: Section) => s.tabs.reduce((sum, t) => sum + (t.count ?? 0), 0);
  const link = (s: Section, cls?: string) => { const Icon = icons[s.id], n = news(s); return <a key={s.id} className={cls} href={s.tabs[0].href} title={s.label} aria-label={n ? `${s.label}, ${n} new` : s.label} aria-current={section?.id === s.id ? "true" : undefined}><span className="icon"><Icon aria-hidden />{n > 0 && <span className="dot" aria-hidden>{n > 99 ? "99+" : n}</span>}</span><span className="name" aria-hidden>{s.label}</span></a>; };
  return <><nav className="rail" aria-label="Main">{sections.map((s) => link(s, main.includes(s.id) ? undefined : "extra"))}
    {(rest.length > 0 || more) && <button type="button" className="more" popoverTarget="more" aria-current={rest.some((s) => s.id === section?.id) ? "true" : undefined}><span className="icon"><Menu aria-hidden /></span><span className="name">More</span></button>}{children}</nav>
    <div id="more" popover="auto" className="sheetmenu">{rest.length > 0 && <nav aria-label="More">{rest.map((s) => link(s))}</nav>}{more}</div></>;
}
export function Tabs({ sections }: { sections: readonly Section[] }) {
  const { section, tab } = useHere(sections);
  if (!section) return null;
  return <nav className="pills" aria-label={section.label}>{section.tabs.map((t) => <a key={t.href} href={t.href} aria-current={t === tab ? "page" : undefined}>{t.label}{!!t.count && <span className="count">{t.count}</span>}</a>)}</nav>;
}
