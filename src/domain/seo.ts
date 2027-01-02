/**
 * Search: the public pages, what robots may crawl, the sitemap, and structured data. Pure, so every rule is tested.
 * Nothing here invents prices, reviews, ratings, customers or company details.
 */
export const baseUrl = (env: Record<string, string | undefined>) => (env.PUBLIC_URL || "https://vardren.co.uk").replace(/\/$/, "");

/** Routes that belong to signed-in people or carry a private token. Never indexed, never in the sitemap. */
export const privateRoutes = ["/office", "/field", "/control", "/client", "/platform", "/login", "/api", "/share", "/vetting", "/reference", "/messages", "/records", "/apply", "/notice", "/demo"] as const;
export const isPrivate = (path: string) => privateRoutes.some((r) => path === r || path.startsWith(`${r}/`));

export type Faq = { q: string; a: string };
export type Block = { h: string; p: string[]; points?: string[] };
export type Page = { path: string; title: string; description: string; h1: string; lead: string; blocks: Block[]; faqs: Faq[]; related: string[]; kind: "feature" | "guide"; crumb: string };

export const featurePages: Page[] = [
  { path: "/martyns-law-software", kind: "feature", crumb: "Martyn's Law", title: "Martyn's Law Compliance Software for UK Venues", description: "Track Martyn's Law readiness site by site: standard and enhanced tiers, procedures, training and evidence in one place. Book a demo with Vardren.",
    h1: "Martyn's Law readiness, site by site", lead: "The Terrorism (Protection of Premises) Act 2025 asks venues and events to be ready to protect people. Vardren keeps each site's tier, procedures, training and evidence together, so you can show what is in place.",
    blocks: [
      { h: "Know each site's tier", p: ["Record the most people expected at once, and Vardren shows the tier: under 200 is out of scope, 200 to 799 is the standard tier, and 800 or more is the enhanced tier."], points: ["Standard tier: evacuation, invacuation, lockdown and communication procedures", "Enhanced tier: everything in standard, plus a designated senior individual and a documented security plan", "Each requirement becomes a step you can assign, review and mark as in place"] },
      { h: "Procedures people have actually read", p: ["Publish assignment instructions and site procedures as versioned documents. Officers acknowledge them before they book on, and you can see who has read the current version."] },
      { h: "An evidence trail, not a certificate", p: ["Training, drills, reviews and incidents sit against the site, ready for the responsible person and the SIA when guidance is followed up. Vardren records preparation. It does not certify compliance: the duty stays with the person responsible for the premises."] },
    ],
    faqs: [
      { q: "When does Martyn's Law come into force?", a: "The Act received Royal Assent in April 2025 with an implementation period of at least 24 months, so the duties are expected to apply from 2027. Check GOV.UK for the commencement date." },
      { q: "Which premises are in scope?", a: "Broadly, qualifying premises and events where 200 or more people may be present at the same time. 200 to 799 is the standard tier; 800 or more is the enhanced tier." },
      { q: "Does Vardren make a site compliant?", a: "No. It keeps your preparation organised and evidenced. The duty belongs to the person responsible for the premises, who should follow the Home Office and SIA guidance." },
      { q: "Can officers see the procedures on their phone?", a: "Yes. Site procedures and assignment instructions are on the officer app, and they acknowledge each new version before their shift." },
    ], related: ["/sia-acs-software", "/lone-worker-security-app", "/guides/martyns-law-readiness-checklist"] },
  { path: "/sia-acs-software", kind: "feature", crumb: "SIA and ACS", title: "SIA ACS and BS 7858 Vetting Software for the UK", description: "SIA licence checks, BS 7858 screening, ACS subcontractor and PAYE rules, and audit-ready evidence in one system. Book a demo with Vardren.",
    h1: "SIA licensing, ACS and BS 7858 vetting, in one record", lead: "Every officer's licence, screening, right to work and training in one workforce passport, checked before they are put on a shift.",
    blocks: [
      { h: "Licences checked, not just stored", p: ["Licence numbers are checked against the SIA register, expiry dates are chased in good time, and the rota refuses a licensable shift for someone whose licence is missing, expired or the wrong type."] },
      { h: "BS 7858 screening with a full history", p: ["Five years of address and work history, references, gaps over 31 days, right to work and criminal record declarations, with every step dated and signed off by a second person where it matters."] },
      { h: "ACS rules built in", p: ["Mark each person as PAYE, director on PAYE, approved subcontractor or personal service company. A personal service company worker is stopped from security shifts (ACS 4.2.1), and a security subcontractor without ACS approval is flagged (ACS 2.4.1)."] },
      { h: "Audit packs on demand", p: ["Print one person's evidence trail for an assessor or client, with who checked what and when."] },
    ],
    faqs: [
      { q: "Does Vardren check the SIA register?", a: "Yes. Licence checks are recorded with the date and result, and repeated on a schedule you set." },
      { q: "Can it stop an unlicensed officer being rostered?", a: "Yes. The rota refuses a licensable shift when the right licence is not on file and checked, and explains why." },
      { q: "What does BS 7858 screening cover?", a: "Identity, five years of address and activity history with gaps explained, references, right to work, and a criminal record declaration or check." },
    ], related: ["/security-fm-platform", "/martyns-law-software", "/guides/sia-acs-subcontracting-and-payroll-rules"] },
  { path: "/security-fm-platform", kind: "feature", crumb: "Security and FM", title: "Security and Facilities Management Software UK", description: "Guarding, cleaning, maintenance, client portal, invoicing and compliance on one site record, for UK security and FM companies. Book a demo.",
    h1: "Security and facilities management on one site record", lead: "One place for the people who guard, clean and maintain a site, the work they do, and the proof your clients ask for.",
    blocks: [
      { h: "One site, every service", p: ["Rotas, patrols, incidents, work orders, statutory maintenance and permits to work all hang off the same site, so nothing is kept twice."] },
      { h: "A client portal that proves delivery", p: ["Clients see hours delivered against their contract, patrols done, checks shared and a statutory compliance matrix for their sites. They can report a fault, which becomes a work order."] },
      { h: "From hours to invoices", p: ["Approved hours flow into pay and invoices, with profit by site and contract."] },
      { h: "Compliance that follows the work", p: ["Licences, vetting, RIDDOR decisions, data protection and Building Safety Act records are kept where the work happens, not in separate spreadsheets."] },
    ],
    faqs: [
      { q: "Can we use it for security only?", a: "Yes. Facilities management is a module you switch on when you need it." },
      { q: "Do clients need an account?", a: "Client contacts sign in with a one-time code sent to their email. They only see their own sites." },
      { q: "Is our data kept in the UK?", a: "Yes. Vardren runs in Google Cloud's London region, and each company's data is separated in the database itself." },
    ], related: ["/statutory-ppm-permits", "/sia-acs-software", "/lone-worker-security-app"] },
  { path: "/statutory-ppm-permits", kind: "feature", crumb: "PPM and permits", title: "Statutory PPM and Permit to Work Software UK", description: "QR asset register, SFG20-aligned statutory PPM, gated permits to work, RAMS, asbestos, COSHH, Legionella and F-Gas in one place. Book a demo.",
    h1: "Statutory maintenance and permits to work, properly gated", lead: "Know what is in date at every site, and make sure nobody starts high-risk work until the checks are done.",
    blocks: [
      { h: "A register of every asset", p: ["Site, building, floor and asset, each with a unique QR label you can print. Scanning a label finds the asset, its maintenance and its work orders."] },
      { h: "Statutory maintenance with red, amber and green", p: ["LOLER, PUWER, gas safety, EICR, TM44 for air conditioning over 12 kW, F-Gas, Legionella and fire safety checks, each with its interval, provider, certificate and evidence."], points: ["Overdue, due within 30 days, or in date, at a glance", "Recording a visit sets the next due date", "A defect found opens a work order"] },
      { h: "Permits that cannot go live until they are safe", p: ["A permit to work is refused while the contractor's insurance has lapsed, their RAMS are not approved, a security contractor is not ACS approved, hot works have no fire watch, electrical work is not isolated, or intrusive work lacks an asbestos sign-off. Someone other than the person who drafted it must issue it."] },
      { h: "Water, asbestos, COSHH and F-Gas", p: ["Water temperatures are judged as they are entered, and a failed reading opens an urgent work order. F-Gas leak-check intervals are worked out from the charge and refrigerant. Asbestos and COSHH registers are kept for the statutory periods."] },
    ],
    faqs: [
      { q: "Does Vardren follow SFG20?", a: "Statutory schedules use the standard intervals for each regime, which you can adjust to match your SFG20 specification or the manufacturer's instructions." },
      { q: "What stops a permit being issued?", a: "The permit gate checks insurance, RAMS approval, ACS status for security contractors, and the controls for hot works, electrical isolation and intrusive work. Any failure is shown in plain words." },
      { q: "What happens when a water temperature fails?", a: "The reading is recorded as a fail, an urgent work order is opened, and the site's supervisors are told." },
      { q: "Is the Building Safety Act golden thread covered?", a: "Yes. Higher-risk buildings are identified from height, storeys and homes, and golden thread records are kept against the building." },
    ], related: ["/security-fm-platform", "/guides/building-safety-act-golden-thread-checklist", "/martyns-law-software"] },
  { path: "/lone-worker-security-app", kind: "feature", crumb: "Lone worker app", title: "Lone Worker Check-In App for UK Security Teams", description: "Offline officer app with timed lone-worker check-ins, calls for help, verified clock-in, QR and NFC patrols and a live control room. Book a demo.",
    h1: "A lone-worker app your officers will actually use", lead: "Timed check-ins, a way to call for help, and a control room that sees the moment someone goes quiet.",
    blocks: [
      { h: "Works without signal", p: ["The officer app keeps working offline. Check-ins, scans and reports are saved on the phone and sent as soon as there is signal, with the time they really happened."] },
      { h: "Check-ins that escalate", p: ["Each lone-working site has its own interval. A missed check-in alerts the control room and supervisors straight away."] },
      { h: "Verified clock-in and patrols", p: ["Where a site asks for it, clock-in location is checked once against the site. Patrol checkpoints use QR or NFC tags, with yes or no questions, and a No reaches a supervisor."] },
      { h: "A live control room", p: ["Controllers see who is on shift, who is working alone, calls for help, open incidents and live permits to work."] },
    ],
    faqs: [
      { q: "Is Vardren an emergency service?", a: "No. Alerts depend on phones, signal and someone in your team answering. In danger, officers should call 999." },
      { q: "Does it track officers all the time?", a: "No. Location is checked once at clock-in where a site asks for it. It is not followed during a shift." },
      { q: "Which phones does it work on?", a: "Any modern iPhone or Android phone, installed from the browser as an app." },
    ], related: ["/sia-acs-software", "/security-fm-platform", "/martyns-law-software"] },
];

export const guidePages: Page[] = [
  { path: "/guides/martyns-law-readiness-checklist", kind: "guide", crumb: "Martyn's Law checklist", title: "Martyn's Law Readiness Checklist for UK Premises", description: "A plain-English checklist for Martyn's Law: work out your tier, write the procedures, train staff and keep evidence. Operational guidance, not legal advice.",
    h1: "Martyn's Law readiness checklist", lead: "A practical list for venues, events and the security teams who work at them, under the Terrorism (Protection of Premises) Act 2025.",
    blocks: [
      { h: "1. Work out whether you are in scope", p: ["Estimate the most people who may be present at the same time, using a reasonable method you can explain. Fewer than 200: not in scope. 200 to 799: standard tier. 800 or more: enhanced tier."] },
      { h: "2. Standard tier procedures", p: ["Write down how you would, as far as reasonably practicable:"], points: ["Evacuate people", "Move people to a safer place inside (invacuation)", "Lock down the premises", "Tell people what is happening"] },
      { h: "3. Enhanced tier extras", p: ["Appoint a designated senior individual, put in place appropriate public protection measures (monitoring, controlling movement, physical safety and security of information), and keep a documented security plan."] },
      { h: "4. Tell the regulator", p: ["Notify the SIA that your premises or event are in scope, once the notification process opens."] },
      { h: "5. Train and rehearse", p: ["Make sure staff know the procedures and their role. Keep records of briefings and exercises."] },
      { h: "6. Keep evidence", p: ["Keep procedures, reviews, training records and changes dated and to hand. Review after any incident or significant change."] },
    ],
    faqs: [
      { q: "Is there a fixed start date?", a: "The Act allows an implementation period of at least 24 months from Royal Assent in April 2025. Check GOV.UK for the confirmed date." },
      { q: "Who enforces Martyn's Law?", a: "The Security Industry Authority is the regulator." },
      { q: "Do security contractors carry the duty?", a: "The duty is on the person responsible for the premises or event. Contractors help them meet it." },
    ], related: ["/martyns-law-software", "/sia-acs-software"] },
  { path: "/guides/sia-acs-subcontracting-and-payroll-rules", kind: "guide", crumb: "ACS subcontracting and payroll", title: "SIA ACS Subcontracting and Payroll Rules Explained", description: "What ACS standards say about approved subcontractors and paying officers through PAYE, not personal service companies. Plain-English operational guidance.",
    h1: "ACS subcontracting and payroll rules, in plain English", lead: "Two parts of the SIA Approved Contractor Scheme standards cause most questions: who you may subcontract to, and how officers must be engaged and paid.",
    blocks: [
      { h: "Subcontracting to approved contractors (ACS 2.4.1)", p: ["Where licensable work is subcontracted, approved contractors are expected to use other approved contractors, and to keep records of who supplied whom. Check each subcontractor's ACS status before they supply anyone, and again when it is due to renew."] },
      { h: "Engaging officers through PAYE (ACS 4.2.1)", p: ["Officers should be directly employed and paid through PAYE, or supplied by an approved subcontractor who does the same. Paying officers through their own personal service company is not acceptable under the scheme."] },
      { h: "What to keep on file", p: ["For each person: how they are engaged and paid. For each subcontractor: ACS status, approval dates and the people they supplied. Keep it dated, so an assessor can see it was checked at the time."] },
      { h: "How Vardren helps", p: ["Each person is marked as PAYE, director on PAYE, approved subcontractor or personal service company. The rota stops a personal service company worker from security shifts, and flags security subcontractors without ACS approval."] },
    ],
    faqs: [
      { q: "Can a self-employed officer work for an approved contractor?", a: "Under the ACS standards, officers should be employed and paid through PAYE, directly or through an approved subcontractor. Check the current standards with the SIA." },
      { q: "Is this legal advice?", a: "No. It is operational guidance. Check the current ACS standards and take advice for your situation." },
      { q: "How often should subcontractor status be checked?", a: "Before they supply anyone, and whenever their approval is due to renew. Record each check." },
    ], related: ["/sia-acs-software", "/security-fm-platform"] },
  { path: "/guides/era-2025-day-1-ssp-for-security-companies", kind: "guide", crumb: "Day-one SSP", title: "Day-One Statutory Sick Pay for Security Companies", description: "How Statutory Sick Pay changed from April 2026: payable from the first day, at the lower of the flat rate or 80% of earnings. Operational guidance.",
    h1: "Day-one sick pay: what changed for security companies", lead: "The Employment Rights Act 2025 changed Statutory Sick Pay from 6 April 2026. Here is what that means for officers on variable hours.",
    blocks: [
      { h: "Paid from the first day", p: ["Statutory Sick Pay is now payable from the first day of sickness, not the fourth. There are no longer unpaid waiting days."] },
      { h: "No lower earnings limit", p: ["Employees earning below the lower earnings limit now qualify. They receive 80% of their average weekly earnings, or the flat rate if that is lower."] },
      { h: "The rate from April 2026", p: ["The weekly rate is the lower of £123.25 or 80% of average weekly earnings. For most full-time officers that means the flat rate; for part-time or low-hours officers, 80% of what they earn."] },
      { h: "What is still to come", p: ["Other Employment Rights Act 2025 measures, such as guaranteed hours offers and reasonable notice of shift changes and cancellations, depend on regulations that are still awaiting commencement. Keep records of shift changes and hours now, so you are ready."] },
      { h: "How Vardren helps", p: ["Vardren works out day-one sick pay from each person's average weekly earnings, logs the notice given for every shift change or cancellation, and flags people whose last 12 weeks averaged well over their contract."] },
    ],
    faqs: [
      { q: "Do waiting days still apply?", a: "No. Since 6 April 2026, SSP is payable from the first day of sickness." },
      { q: "What if someone earns very little?", a: "They now qualify, and receive 80% of their average weekly earnings where that is less than the flat rate." },
      { q: "Is this legal or payroll advice?", a: "No. It is operational guidance. Check GOV.UK and your payroll provider for the current rates." },
    ], related: ["/security-fm-platform", "/sia-acs-software"] },
  { path: "/guides/building-safety-act-golden-thread-checklist", kind: "guide", crumb: "Golden thread checklist", title: "Building Safety Act Golden Thread Checklist", description: "Is your building higher-risk under the Building Safety Act 2022? A plain-English golden thread checklist for FM teams. Operational guidance only.",
    h1: "Building Safety Act golden thread checklist", lead: "For facilities teams working in higher-risk residential buildings under the Building Safety Act 2022.",
    blocks: [
      { h: "Is it a higher-risk building?", p: ["A building in England is higher-risk if it is at least 18 metres high or has at least 7 storeys, and contains at least 2 residential units."] },
      { h: "Who is responsible", p: ["Each higher-risk building has one or more accountable persons, with a principal accountable person. Know who they are for every building you work in."] },
      { h: "What the golden thread holds", p: ["Accurate, up-to-date information about the building's design, construction and safety, kept digitally and available to those who need it:"], points: ["Registration with the Building Safety Regulator", "The safety case and safety case report", "Fire and structural safety information", "Change control records", "Mandatory occurrence reports", "The residents' engagement strategy"] },
      { h: "What FM teams should do", p: ["Record maintenance and changes that affect fire or structural safety, report safety occurrences promptly, and make sure what you record reaches the accountable person's golden thread."] },
    ],
    faqs: [
      { q: "Does the 18-metre rule apply on its own?", a: "No. The building must also contain at least 2 residential units to be higher-risk." },
      { q: "Is this legal advice?", a: "No. It is operational guidance. Check the Building Safety Regulator's guidance on GOV.UK." },
      { q: "Can Vardren keep golden thread records?", a: "Yes. Golden thread records are kept against each building, and higher-risk buildings are identified from their details." },
    ], related: ["/statutory-ppm-permits", "/security-fm-platform"] },
];

export const homeFaqs: Faq[] = [
  { q: "What is Vardren?", a: "An operations platform for UK security and facilities management companies: rotas, vetting, patrols, incidents, statutory maintenance, permits to work, client reporting and pay, in one system." },
  { q: "Is it built for UK law?", a: "Yes. It follows BS 7858 screening, SIA licensing and ACS rules, Martyn's Law tiers, RIDDOR, statutory maintenance regimes and UK GDPR." },
  { q: "Where is our data kept?", a: "In Google Cloud's London region, with each company's data separated in the database itself." },
  { q: "How do officers use it?", a: "Through an app on their own phone that works without signal, for shifts, check-ins, patrols and reports." },
  { q: "How much does it cost?", a: "Pricing depends on the number of officers and the modules you need. Contact us for pricing." },
];

export const standards = ["Martyn's Law", "BS 7858:2019", "BS 10800", "BS 7499", "SIA ACS", "SFG20", "LOLER", "Gas Safety Regulations", "ACOP L8", "F-Gas", "CAR 2012", "COSHH", "Building Safety Act 2022", "RIDDOR 2013", "UK GDPR and DUAA 2025"];

export const home = { path: "/", title: "Vardren | UK Security & Facilities Management Software", description: "Run shifts, BS 7858 vetting, SIA ACS, Martyn's Law, statutory PPM, permits to work and incidents in one UK platform. Book a demo with Vardren." };
export const guidesIndex = { path: "/guides", title: "UK Security and FM Law Guides | Vardren", description: "Plain-English guides to Martyn's Law, ACS subcontracting, day-one sick pay and the Building Safety Act golden thread, for UK security and FM teams." };
export const allPages = [...featurePages, ...guidePages];
export const pageAt = (path: string) => allPages.find((p) => p.path === path);
export const published = "2027-01-01";

// ---------------------------------------------------------------------------------------------------------------------- Crawling
export type Robots = { rules: { userAgent: string; allow?: string | string[]; disallow?: string | string[] }[]; sitemap?: string };
export function robotsFor(env: Record<string, string | undefined>): Robots {
  if (env.SURFACE === "platform") return { rules: [{ userAgent: "*", disallow: "/" }] };
  return { rules: [{ userAgent: "*", allow: ["/", "/start", ...featurePages.map((p) => p.path), "/guides/", "/privacy", "/terms", "/data-processing"], disallow: [...privateRoutes] }], sitemap: `${baseUrl(env)}/sitemap.xml` };
}
export type SitemapEntry = { url: string; lastModified: string; changeFrequency: "weekly" | "monthly" | "yearly"; priority: number };
export function sitemapFor(env: Record<string, string | undefined>, legalPublished: boolean): SitemapEntry[] {
  if (env.SURFACE === "platform") return [];
  const b = baseUrl(env), e = (path: string, changeFrequency: SitemapEntry["changeFrequency"], priority: number): SitemapEntry => ({ url: `${b}${path === "/" ? "" : path}`, lastModified: published, changeFrequency, priority });
  return [e("/", "weekly", 1), ...featurePages.map((p) => e(p.path, "monthly", 0.9)), e("/guides", "monthly", 0.7), ...guidePages.map((p) => e(p.path, "monthly", 0.6)),
    ...(legalPublished ? [e("/start", "monthly", 0.8), e("/privacy", "yearly", 0.3), e("/terms", "yearly", 0.3), e("/data-processing", "yearly", 0.3)] : [])];
}

// ------------------------------------------------------------------------------------------------------------- Structured data
/** Safe inside a script element: "<" can never close it early. */
export const jsonLdText = (data: unknown) => JSON.stringify(data).replace(/</g, "\\u003c");
export type Price = { perOfficerPence: number; minimumPence: number; trialDays: number } | null;
export const organisationLd = (b: string) => ({ "@context": "https://schema.org", "@type": "Organization", name: "Vardren Technologies", url: b, logo: `${b}/icons/icon-512.png`, areaServed: "GB" });
export function softwareLd(b: string, description: string, price: Price) {
  return { "@context": "https://schema.org", "@type": "SoftwareApplication", name: "Vardren", applicationCategory: "BusinessApplication", operatingSystem: "Web, iOS, Android", inLanguage: "en-GB", areaServed: "GB", url: b, description,
    ...(price ? { offers: { "@type": "Offer", price: (price.perOfficerPence / 100).toFixed(2), priceCurrency: "GBP", description: "Per active officer, per month" } } : {}) };
}
export const faqLd = (faqs: Faq[]) => ({ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: faqs.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })) });
export const breadcrumbLd = (b: string, trail: [string, string][]) => ({ "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: trail.map(([name, path], i) => ({ "@type": "ListItem", position: i + 1, name, item: `${b}${path === "/" ? "" : path}` })) });
export const articleLd = (b: string, p: Page) => ({ "@context": "https://schema.org", "@type": "Article", headline: p.h1, description: p.description, datePublished: published, dateModified: published, inLanguage: "en-GB", mainEntityOfPage: `${b}${p.path}`, author: { "@type": "Organization", name: "Vardren Technologies" }, publisher: { "@type": "Organization", name: "Vardren Technologies", logo: { "@type": "ImageObject", url: `${b}/icons/icon-512.png` } } });
export const trailFor = (p: Page): [string, string][] => p.kind === "guide" ? [["Home", "/"], ["Guides", "/guides"], [p.crumb, p.path]] : [["Home", "/"], [p.crumb, p.path]];
