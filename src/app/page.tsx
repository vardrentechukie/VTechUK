import { BadgeCheck, CalendarRange, ClipboardCheck, FileLock2, ShieldAlert, Wrench } from "lucide-react";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Faqs, JsonLd, MarketingShell, b, demoHref, priceNow } from "@/components/marketing";
import { homeFor } from "@/domain/access";
import { faqLd, home, homeFaqs, organisationLd, softwareLd, standards } from "@/domain/seo";
import { principalFromCookie, sessionCookie, signedIn } from "@/server/principal";
import { hostTenant, wrongWorkspace } from "@/server/tenant/current-tenant";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: { absolute: home.title }, description: home.description, alternates: { canonical: "/" }, robots: { index: true, follow: true } };

const capabilities = [
  { icon: ShieldAlert, h: "Martyn's Law readiness", p: "Each site's tier from its expected numbers, the procedures it needs, and the evidence that they are in place.", href: "/martyns-law-software" },
  { icon: BadgeCheck, h: "BS 7858 and SIA ACS", p: "Licences checked against the SIA register, five-year screening, and ACS subcontractor and PAYE rules, before anyone is rostered.", href: "/sia-acs-software" },
  { icon: CalendarRange, h: "Rotas and ERA 2025 checks", p: "Rest, working time, licences and right to work checked as you build the rota, with day-one sick pay and shift notice records.", href: "/security-fm-platform" },
  { icon: ClipboardCheck, h: "Lone workers and control room", p: "Timed check-ins, calls for help, verified clock-in and QR or NFC patrols, watched live from the control room.", href: "/lone-worker-security-app" },
  { icon: Wrench, h: "Statutory PPM and permits to work", p: "A QR asset register, statutory maintenance in red, amber and green, and permits that cannot go live until they are safe.", href: "/statutory-ppm-permits" },
  { icon: FileLock2, h: "Evidence and client portal", p: "Fingerprinted evidence with a chain of custody, and a portal where clients see delivery, checks and compliance for their sites.", href: "/security-fm-platform" },
];

export default async function Home() {
  if (process.env.SURFACE === "platform") redirect("/platform");
  // A company's own address is its sign-in: send people to their work, or to sign in.
  if (await hostTenant()) redirect(homeFor((await signedIn()).role));
  const p = await principalFromCookie((await cookies()).get(sessionCookie)?.value);
  if (p && !(await wrongWorkspace(p.organisationId))) redirect(homeFor(p.role));
  const base = b(), demo = demoHref();
  return <MarketingShell>
    <JsonLd data={organisationLd(base)} /><JsonLd data={softwareLd(base, home.description, priceNow)} /><JsonLd data={faqLd(homeFaqs)} />
    <section className="mk-hero"><div className="mk-wrap mk-narrow">
      <p className="mk-kicker">For UK security and facilities management companies</p>
      <h1>UK Security &amp; Facilities Management in One System</h1>
      <p className="mk-lead">Rotas, vetting, patrols, incidents, statutory maintenance, permits to work and client reporting, built around UK law and kept in one place, so your office spends less time on paperwork and more on the work.</p>
      <p className="mk-row"><a className="mk-btn mk-lg" href={demo}>Book a demo</a><a className="mk-link" href="/login">Staff sign-in</a></p>
    </div></section>
    <section className="mk-section" aria-labelledby="what"><div className="mk-wrap"><h2 id="what">What it does</h2>
      <div className="mk-grid">{capabilities.map((c) => <a key={c.h} className="mk-card" href={c.href}><c.icon aria-hidden /><h3>{c.h}</h3><p>{c.p}</p><span className="mk-more">Read more</span></a>)}</div></div></section>
    <section className="mk-section mk-alt" aria-labelledby="law"><div className="mk-wrap"><h2 id="law">Built for UK law</h2><p className="mk-muted">The standards and regulations Vardren&apos;s checks and records follow.</p>
      <ul className="mk-standards">{standards.map((s) => <li key={s}>{s}</li>)}</ul></div></section>
    <Faqs faqs={homeFaqs} />
    <section className="mk-band"><div className="mk-wrap mk-row mk-between"><p>Pricing depends on your officers and the modules you need. Contact us for pricing.</p><a className="mk-btn mk-lg" href={demo}>Book a demo</a></div></section>
  </MarketingShell>;
}
