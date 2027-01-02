import type { LegalEntity } from "../config/legal.ts";
import { CURRENT_DPIA_VERSION } from "./data-protection.ts";

/**
 * The UK GDPR article 35 data protection impact assessment for Vardren, as structured content for the in-app page and its print version.
 * It is a draft until an administrator records a formal approval in dpia_reviews, and until the legal entity details are filled in.
 */
export type Risk = { id: string; risk: string; inherent: [number, number]; mitigations: string; residual: [number, number]; owner: string };
export type DpiaTable = { head: string[]; rows: string[][] };
export type DpiaSection = { id: string; h: string; p?: string[]; table?: DpiaTable; list?: string[] };
export type Dpia = { id: string; version: string; title: string; assessed: string; nextReview: string; control: [string, string][]; sections: DpiaSection[]; risks: Risk[]; triggers: string[] };

export const score = ([l, i]: [number, number]) => l * i;
/** Low to 5, medium to 11, high to 19, very high above. */
export const riskBand = (n: number): "low" | "medium" | "high" | "very-high" => (n <= 5 ? "low" : n <= 11 ? "medium" : n <= 19 ? "high" : "very-high");
export const bandWords = { low: ["Low", "good"], medium: ["Medium", "warn"], high: ["High", "bad"], "very-high": ["Very high", "bad"] } as const;

export const risks: Risk[] = [
  { id: "R1", risk: "One company's information shown to another through a query or key mistake", inherent: [3, 5], mitigations: "Row level security on every table (app.org_id) with a least-privilege application role; composite tenant keys so rows cannot link across companies; database isolation tests in CI", residual: [1, 5], owner: "Engineering" },
  { id: "R2", risk: "Account takeover or credential stuffing", inherent: [4, 5], mitigations: "Second step for every role, officers included (passkey or authenticator app); rate limits; leaked-password check by 5-character prefix; scrypt with a pepper; 8-hour sessions", residual: [1, 4], owner: "Engineering" },
  { id: "R3", risk: "Staff reading medical, intelligence or vetting records they should not", inherent: [3, 5], mitigations: "Medical and intelligence need a personal permission agreed by a second administrator; intelligence opens for a stated reason and a limited time; every reading is logged", residual: [1, 4], owner: "Customer administrator" },
  { id: "R4", risk: "Excessive or hidden monitoring of officers' location", inherent: [3, 4], mitigations: "Location checked once at clock-in against the site, never tracked during a shift; lone-worker rules visible per site; told in the first-sign-in notice", residual: [1, 3], owner: "Customer operations" },
  { id: "R5", risk: "The assistant disclosing too much, being misled by injected text, or sending data abroad", inherent: [3, 4], mitigations: "Read-only tools scoped to the user's own permissions; medical and intelligence excluded; tool results treated as untrusted; off unless THEO_ENABLED and THEO_TERMS_CONFIRMED; region pinned to europe-west2", residual: [1, 3], owner: "Engineering and legal" },
  { id: "R6", risk: "A harmful file uploaded in chat, evidence or vetting", inherent: [3, 4], mitigations: "Separate intake bucket that empties after a day; file signatures checked; private virus scanner; strict download headers", residual: [1, 3], owner: "Platform operations" },
  { id: "R7", risk: "Keeping personal information too long, or deleting statutory records too soon", inherent: [3, 4], mitigations: "Retention choices per company with a week's grace and holds; statutory facilities periods; acknowledgement records kept at least six years", residual: [1, 3], owner: "Customer administrator" },
  { id: "R8", risk: "Missing the 72-hour ICO deadline, a one-month subject access deadline, or a complaint", inherent: [4, 4], mitigations: "Breach register with the 72-hour clock and a required reason when not reported; request register with search log and redaction check; reminders at 48 and 72 hours and 5 days before", residual: [1, 4], owner: "Privacy lead" },
  { id: "R9", risk: "Sensitive details in email or phone alerts, or an unassessed transfer to a US sub-processor", inherent: [3, 4], mitigations: "Alerts carry a title and a link only; signed data processing agreements, UK IDTA or addendum and a transfer risk assessment for Resend", residual: [1, 3], owner: "Founder and legal" },
  { id: "R10", risk: "Sharing too much on the client portal, or no proof people were told how their information is used", inherent: [3, 3], mitigations: "Client portal hides medical and intelligence and shortens names; first-sign-in notice with an append-only acknowledgement record", residual: [1, 2], owner: "Engineering and customer administrator" },
];

export function dpia(c: LegalEntity): Dpia {
  return {
    id: `DPIA-VARDREN-${CURRENT_DPIA_VERSION}`, version: CURRENT_DPIA_VERSION, title: "Data protection impact assessment: Vardren security and facilities platform", assessed: "2027-01-01", nextReview: "2028-01-01",
    control: [["Organisation", `${c.name} (company ${c.companyNumber}, registered in ${c.registeredIn}, ${c.address})`], ["ICO registration", c.icoNumber], ["Privacy contact", c.privacyEmail], ["Hosting", "Google Cloud, europe-west2 (London)"], ["Law", "UK GDPR, Data Protection Act 2018, Data (Use and Access) Act 2025, PECR"]],
    sections: [
      { id: "overview", h: "1. What the processing is", p: ["Vardren is a cloud service used by UK security and facilities companies for staff records, BS 7858 vetting, SIA and ACS compliance, rotas, lone-worker checks, patrols, incidents and RIDDOR, evidence, a client portal, invoicing, payroll preparation, statutory facilities registers, and an optional read-only assistant.", "Processor: for everything a customer company puts in about its staff, applicants, clients, visitors and incidents. Each customer is the controller of its own workspace.", "Controller: for Vardren's own platform administration, account enquiries, billing, support access grants, platform sign-in and the security records needed to protect the service."],
        list: ["Officers, engineers, cleaning and facilities staff, supervisors, controllers, administrators", "Applicants, candidates and referees", "Client representatives and people given a share link", "Members of the public, visitors and contractors named in reports", "Subcontractors and permit holders"] },
      { id: "threshold", h: "2. Why a DPIA is needed", table: { head: ["ICO high-risk indicator", "Applies", "How"], rows: [
        ["Systematic monitoring", "Yes", "Clock-in location check, patrol scans, lone-worker check-ins"],
        ["Special category data (article 9)", "Yes", "Medical reports, injuries, RIDDOR, sickness and sick pay, exposure registers"],
        ["Criminal offence data (article 10)", "Yes", "BS 7858 screening, criminal record declarations, SIA licence checks"],
        ["Sensitive observations about people", "Yes", "Intelligence records, people and vehicles of interest, exclusions"],
        ["Vulnerable people", "Yes", "Vulnerable-client sites, incidents involving children, monitored employees"],
        ["New technology", "Yes", "The optional assistant on Vertex AI"],
        ["Sharing with others", "Yes", "Client portal, share links, payroll exports, incident reports"]] } },
      { id: "inventory", h: "3. What is held, and where", table: { head: ["Area", "Tables and storage", "Examples", "Sensitivity"], rows: [
        ["Identity and access", "people, logins, sessions, passkeys, client_users, platform_logins, dp_acknowledgements", "Name, work email, role, password hash, sealed authenticator secret, passkeys, notice acknowledgements", "High"],
        ["Vetting and workforce passport", "items (screening, references, right to work, licences), vetting records, licence_checks", "Address and work history, referees' answers, ID and right-to-work files, SIA checks, engagement type", "Very high"],
        ["Rotas, time and pay", "shifts, pay_rates, pay_runs, invoices, shift_notice_log", "Shift times, clock-in checks, leave and absence, sick pay, pay rates", "High"],
        ["Operations and patrols", "records, patrol_scans, patrol_windows, form_templates", "Occurrence book, scans, handovers, checks", "Medium to high"],
        ["Incidents, medical and intelligence", "incident_cases, incident_actions, intel_access, sensitive_views, items", "Witnesses, injuries, RIDDOR, medical reports, people and vehicles of interest", "Very high"],
        ["Evidence and documents", "evidence, custody_events, documents, storage buckets", "Photos, videos, CCTV stills, chain of custody, signed policies", "High"],
        ["Messages and alerts", "channels, messages, message_files, notifications, outbox, push_subscriptions", "Chat, scanned attachments, push endpoints, email metadata", "Medium to high"],
        ["Facilities", "fm_assets, statutory_schedules, work_orders, fm_contractors, permits_to_work, asbestos_register, legionella_logs, fgas_assets", "Contractor insurance and RAMS, permit sign-offs, exposure registers, water logs", "Medium to high"],
        ["Assistant (optional)", "theo messages, Vertex AI", "Questions, permitted read-only results, answers", "High"],
        ["Audit and governance", "audit_events, platform_audit, support_grants, job_runs", "Who did what and when, support access codes", "High"]] } },
      { id: "basis", h: "4. Lawful basis", p: ["The first-sign-in notice is transparency and accountability under articles 5(2), 13 and 14. It is not consent, which is rarely valid between employer and worker."], table: { head: ["Processing", "Article 6", "Article 9 or 10 condition"], rows: [
        ["Sign-in, second step, sessions, audit and security monitoring", "6(1)(f) legitimate interests; 6(1)(b) contract", "None"],
        ["Rotas, pay, sick pay, leave, Employment Rights Act duties", "6(1)(b) contract; 6(1)(c) legal obligation", "Health and sick pay: 9(2)(b) with DPA 2018 schedule 1 paragraph 1"],
        ["SIA licence checks, BS 7858 vetting, criminal record declarations", "6(1)(c) legal obligation (PSIA 2001); 6(1)(f)", "Article 10 with schedule 1 paragraphs 1 and 6; each customer needs an appropriate policy document"],
        ["Clock-in location and lone-worker checks", "6(1)(c) health and safety duty; 6(1)(f)", "None"],
        ["Medical and RIDDOR records", "6(1)(c) RIDDOR 2013, HSWA 1974; 6(1)(f)", "9(2)(b) or 9(2)(h) with schedule 1 paragraphs 1 and 2"],
        ["Intelligence, people and vehicles of interest, exclusions", "6(1)(f) crime prevention and safety", "Where criminal: article 10 with schedule 1 paragraph 10"],
        ["Statutory facilities registers", "6(1)(c); 6(1)(f)", "Exposure linked to a person: 9(2)(b) or (h)"],
        ["Client portal", "6(1)(b); 6(1)(f)", "Never includes medical or intelligence"],
        ["Assistant", "6(1)(f)", "Medical and intelligence blocked by design"],
        ["Support access and billing", "6(1)(b); 6(1)(c) tax records", "None"]] } },
      { id: "proportionality", h: "5. Necessity and minimisation", list: [
        "Medical and intelligence permissions are in no role, administrators included; each needs a personal grant agreed by a second administrator, and intelligence needs a reason and expires.",
        "The assistant is read-only, sees only what the user can, never medical or intelligence, and is off unless two settings say otherwise.",
        "The client portal hides medical and intelligence records, shortens officers' names and withholds personal documents.",
        "Phone and email alerts carry a title and a link only.",
        "The leaked-password check sends only 5 characters of a SHA-1 fingerprint.",
        "Uploads land in a separate bucket that empties after a day, are checked by signature and virus-scanned before use.",
        "Deleting a company removes every row it owns; retention choices have a week's grace and respect holds and open incidents.",
        "Everyone acknowledges the current notice before using the app; the record keeps a keyed hash of the address, not the address.",
      ] },
      { id: "processors", h: "6. Sub-processors and transfers", table: { head: ["Sub-processor", "Purpose", "What it receives", "Where", "Safeguard"], rows: [
        ["Google Cloud (Cloud Run, Cloud SQL, Cloud Storage, Secret Manager)", "Hosting, database, files, secrets", "Everything", "UK, europe-west2", "No transfer for core storage; encrypted at rest and in transit"],
        ["Google Vertex AI (optional)", "The assistant", "Questions and permitted read-only results", "Set by THEO_LOCATION; should be europe-west2", "Off unless THEO_ENABLED and THEO_TERMS_CONFIRMED; no-training enterprise terms and a signed DPA"],
        ["Resend", "Email", "Address, subject and body", "Confirm current region", "Signed DPA, UK IDTA or addendum, transfer risk assessment"],
        ["Apple, Google and Mozilla push services", "Phone and browser alerts", "Subscription endpoint, a title and a link", "Global", "No personal details in the alert"],
        ["Have I Been Pwned (optional)", "Leaked-password check", "5 characters of a SHA-1 fingerprint", "Global", "k-anonymity"]] } },
      { id: "security", h: "7. Security measures", list: [
        "PostgreSQL 16 row level security on every company table, a least-privilege application role and a separate platform role.",
        "Session cookies that are __Host-, HttpOnly, SameSite=Lax and Secure; 8-hour sessions; a fresh sign-in within 15 minutes for high-impact actions.",
        "A second step for every role: passkey, or authenticator app with recovery codes.",
        "scrypt password hashing with an HKDF-derived pepper; authenticator secrets sealed with AES-256-GCM; recovery codes stored as keyed hashes.",
        "Strict security headers: HSTS, nosniff, DENY framing, referrer and permissions policies, content security policy.",
        "An append-only audit trail; Vardren staff reach a company only through a time-limited support code that company issues.",
        "Weekly dependency updates, a high-severity audit in CI, and a 14-day patching target for anything scoring 7 or more.",
      ] },
      { id: "consultation", h: "9. Consultation and rights", p: [
        "Customers should consult their staff, supervisors and, where there is one, the union or staff representatives, about lone-worker intervals, clock-in location checks and monitoring before they start.",
        `Requests about a customer's information are passed to that customer without delay. Requests about Vardren's own records go to ${c.privacyEmail}.`,
        "Subject access: searches are reasonable and proportionate; the steps, places searched, exemptions and redactions are logged with the request. One calendar month, with the clock stopped while identity or clarification is awaited.",
        "Complaints (Data (Use and Access) Act 2025): acknowledged without undue delay, investigated, the outcome given, and the person told of their right to complain to the ICO.",
        "Breaches: logged at once with the 72-hour clock; if not reported, the reason is recorded. People at high risk are told without undue delay.",
      ] },
    ],
    risks,
    triggers: ["Switching the assistant on in production, or changing its region", "Adding biometrics, facial recognition, continuous location, or live CCTV or body-worn video", "Adding a sub-processor", "Any high-severity breach", "A material change in data protection or private security law"],
  };
}
