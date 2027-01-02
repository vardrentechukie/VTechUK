import { DemoBand, JsonLd, MarketingShell, b, metaFor } from "@/components/marketing";
import { breadcrumbLd, guidePages, guidesIndex } from "@/domain/seo";
export const metadata = metaFor(guidesIndex.path, guidesIndex.title, guidesIndex.description);
export default function Guides() {
  return <MarketingShell><JsonLd data={breadcrumbLd(b(), [["Home", "/"], ["Guides", "/guides"]])} />
    <section className="mk-hero small"><div className="mk-wrap mk-narrow"><nav aria-label="Breadcrumb" className="mk-crumbs"><a href="/">Home</a> / <span aria-current="page">Guides</span></nav><h1>UK security and FM law, in plain English</h1><p className="mk-lead">Practical guides to the rules that change how security and facilities companies work. Operational guidance, not legal advice.</p></div></section>
    <section className="mk-section"><div className="mk-wrap mk-narrow"><ul className="mk-related">{guidePages.map((g) => <li key={g.path}><a href={g.path}><strong>{g.h1}</strong><span>{g.lead}</span></a></li>)}</ul></div></section>
    <DemoBand /></MarketingShell>;
}
