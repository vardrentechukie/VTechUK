import type { Metadata } from "next";
import type { ReactNode } from "react";
import { brand } from "@/config/brand";
import { legal } from "@/config/legal";
import { price } from "@/config/plans";
import { articleLd, baseUrl, breadcrumbLd, faqLd, featurePages, guidePages, pageAt, published, trailFor, type Faq, type Page } from "@/domain/seo";

/** Structured data. The text is escaped so nothing in it can close the script element. It is data, never run. */
export const JsonLd = ({ data }: { data: unknown }) => <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />;

/** "Book a demo" goes through /demo, which picks the destination when clicked, so static pages follow DEMO_BOOKING_URL without a rebuild. */
export const demoHref = () => "/demo";
export const b = () => baseUrl(process.env);
export const priceNow = price;

export function metaFor(path: string, title: string, description: string): Metadata {
  return { title: { absolute: title }, description, alternates: { canonical: path }, robots: { index: true, follow: true }, openGraph: { type: "website", locale: "en_GB", siteName: brand.name, title, description, url: path }, twitter: { card: "summary_large_image", title, description } };
}

export function MarketingShell({ children }: { children: ReactNode }) {
  const demo = demoHref();
  /* eslint-disable @next/next/no-img-element */
  return <div className="mk">
    <header className="mk-head"><div className="mk-wrap mk-row"><a href="/" className="mk-logo" aria-label={`${brand.name} home`}><img src={brand.assets.wordmark} alt={brand.name} width={124} height={27} /></a>
      <nav aria-label="Main" className="mk-nav"><a href="/security-fm-platform">Platform</a><a href="/guides">Law guides</a><a href="/login" className="mk-signin">Sign in</a><a href={demo} className="mk-btn">Book a demo</a></nav></div></header>
    <main id="main">{children}</main>
    <footer className="mk-foot"><div className="mk-wrap mk-footgrid">
      <div><img src={brand.assets.wordmark} alt={brand.name} width={110} height={24} /><p className="mk-muted">{brand.positioning}</p><p className="mk-muted">Built and hosted in the UK.</p></div>
      <nav aria-label="Platform"><h2>Platform</h2>{featurePages.map((p) => <a key={p.path} href={p.path}>{p.crumb}</a>)}</nav>
      <nav aria-label="Guides"><h2>Guides</h2><a href="/guides">All guides</a>{guidePages.map((p) => <a key={p.path} href={p.path}>{p.crumb}</a>)}</nav>
      <nav aria-label="Company"><h2>Vardren</h2><a href="/login">Sign in</a><a href={demo}>Book a demo</a>{legal && <><a href="/start">Get Vardren</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/data-processing">Data processing</a></>}</nav>
    </div></footer>
  </div>;
}

export const Faqs = ({ faqs }: { faqs: Faq[] }) => <section className="mk-section" aria-labelledby="faq"><div className="mk-wrap mk-narrow"><h2 id="faq">Questions people ask</h2><div className="mk-faqs">{faqs.map((f) => <details key={f.q}><summary><h3>{f.q}</h3></summary><p>{f.a}</p></details>)}</div></div></section>;
export const DemoBand = ({ text = "See it with your own sites and shifts." }: { text?: string }) => <section className="mk-band"><div className="mk-wrap mk-row mk-between"><p>{text}</p><a className="mk-btn mk-lg" href={demoHref()}>Book a demo</a></div></section>;

/** A feature page or a guide, from its definition. */
export function LandingPage({ path }: { path: string }) {
  const p = pageAt(path) as Page, base = b(), trail = trailFor(p), guide = p.kind === "guide";
  return <MarketingShell>
    <JsonLd data={breadcrumbLd(base, trail)} /><JsonLd data={faqLd(p.faqs)} />{guide && <JsonLd data={articleLd(base, p)} />}
    <section className="mk-hero small"><div className="mk-wrap mk-narrow">
      <nav aria-label="Breadcrumb" className="mk-crumbs">{trail.map(([name, href], i) => i < trail.length - 1 ? <span key={href}><a href={href}>{name}</a> / </span> : <span key={href} aria-current="page">{name}</span>)}</nav>
      <h1>{p.h1}</h1><p className="mk-lead">{p.lead}</p>
      {guide ? <p className="mk-muted small">Published and updated {new Date(published).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}. Operational guidance, not legal advice.</p> : <p className="mk-row"><a className="mk-btn mk-lg" href={demoHref()}>Book a demo</a><a className="mk-link" href="/login">Staff sign-in</a></p>}
    </div></section>
    <section className="mk-section"><div className="mk-wrap mk-narrow mk-prose">{p.blocks.map((x) => <div key={x.h}><h2>{x.h}</h2>{x.p.map((t, i) => <p key={i}>{t}</p>)}{x.points && <ul>{x.points.map((t) => <li key={t}>{t}</li>)}</ul>}</div>)}
      {guide && <p className="mk-note">This guide is operational guidance to help you plan. It is not legal advice. Check the current law and official guidance, and take advice for your situation.</p>}</div></section>
    <Faqs faqs={p.faqs} />
    <section className="mk-section"><div className="mk-wrap mk-narrow"><h2>Related</h2><ul className="mk-related">{p.related.map((r) => { const x = pageAt(r)!; return <li key={r}><a href={r}><strong>{x.h1}</strong><span>{x.lead.split(". ")[0]}.</span></a></li>; })}</ul></div></section>
    <DemoBand />
  </MarketingShell>;
}
