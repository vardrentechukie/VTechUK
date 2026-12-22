/**
 * Company onboarding: the in-depth setup that follows organisation signup.
 * Pure data and validation so the wizard, the server and the tests share one set of rules.
 * The server validates every step again before anything is saved.
 */

export const onboardingSteps = ["company", "services", "compliance", "contacts", "sites", "operations", "modules", "team", "review"] as const;
export type OnboardingStep = (typeof onboardingSteps)[number];

export const onboardingStepInfo: Record<OnboardingStep, { label: string; title: string; body: string }> = {
  company: { label: "Company", title: "Company details", body: "Your legal entity. These details appear on reports, statements and client documents." },
  services: { label: "Services", title: "What you do", body: "We use this to set your terminology and recommend the right modules." },
  compliance: { label: "Compliance", title: "Licensing and compliance", body: "Your regulator, approved contractor status and what you check for every member of staff." },
  contacts: { label: "Contacts", title: "Key contacts", body: "Who clients, staff and regulators reach, including your 24-hour control number." },
  sites: { label: "Sites", title: "Clients and sites", body: "The clients you work for and the places your team works. You can add more at any time." },
  operations: { label: "Operations", title: "Shifts, pay and working time", body: "Shift patterns, pay rules and the working time limits used when you build rosters." },
  modules: { label: "Modules", title: "Choose your modules", body: "Switch on what you need now. Everything can be changed later in Administration." },
  team: { label: "Team", title: "Invite your team and secure access", body: "Invite managers and staff, and decide how strictly sign-in is protected." },
  review: { label: "Review", title: "Review and launch", body: "Check everything below. You can edit any section before you launch." },
};

export type Country = "GB" | "IE";
export type Jurisdiction = "scotland" | "england" | "wales" | "northern-ireland" | "ireland";
export type CompanyType = "limited" | "plc" | "llp" | "partnership" | "sole-trader" | "charity" | "public-body";
export type OrgType = "contractor" | "in-house" | "events" | "venue" | "facilities" | "medical" | "public-sector";
export type AcsStatus = "approved" | "working-towards" | "not-approved" | "not-applicable";

export type Address = { line1: string; line2: string; town: string; county: string; postcode: string };
export type Person = { name: string; role: string; email: string; phone: string };
export type ShiftPattern = { name: string; kind: "Day" | "Night" | "Early" | "Late" | "Other"; start: string; end: string; days: string[] };
/** Site jurisdictions are the legal frameworks the app's reports support. */
export type SiteJurisdiction = "scotland" | "england" | "wales" | "northern-ireland";
export const siteJurisdictions: SiteJurisdiction[] = ["scotland", "england", "wales", "northern-ireland"];
export type OnboardingSite = { id?: string; name: string; code: string; client: string; address: string; postcode: string; jurisdiction: SiteJurisdiction };
export type OnboardingInvite = { email: string; roleId: string; siteCodes: string[] };

export type OnboardingProfile = {
  company: { legalName: string; tradingName: string; companyType: CompanyType | ""; country: Country; companyNumber: string; vatNumber: string; address: Address; phone: string; website: string };
  services: { orgType: OrgType | ""; services: string[]; headcount: string; regions: Jurisdiction[] };
  compliance: { acsStatus: AcsStatus | ""; acsReference: string; psaLicence: string; licenceTypes: string[]; vettingStandard: string; rightToWork: boolean; licenceReminderDays: number; trainingCourses: string[]; insurer: string; publicLiabilityCover: string; insuranceRenewal: string };
  contacts: { primary: Person; operations: Person; billingEmail: string; dataProtection: { name: string; email: string }; icoNumber: string };
  sites: { clients: { name: string; sector: string }[]; sites: OnboardingSite[] };
  operations: { timezone: "Europe/London" | "Europe/Dublin"; weekStart: "Monday" | "Sunday"; shiftPatterns: ShiftPattern[]; hourlyRate: string; overtimeAfterHours: number; overtimeMultiplier: number; nightPremium: string; maxShiftHours: number; minRestHours: number; weeklyHoursLimit: number; trackOptOuts: boolean; loneWorkerMinutes: number };
  modules: { apps: string[] };
  team: { invites: OnboardingInvite[]; requireMfa: boolean; sessionHours: number };
};

export type StepErrors = Record<string, string>;

export const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export const companyTypes: { id: CompanyType; label: string; needsNumber: boolean }[] = [
  { id: "limited", label: "Private limited company", needsNumber: true },
  { id: "plc", label: "Public limited company", needsNumber: true },
  { id: "llp", label: "Limited liability partnership", needsNumber: true },
  { id: "partnership", label: "Partnership", needsNumber: false },
  { id: "sole-trader", label: "Sole trader", needsNumber: false },
  { id: "charity", label: "Charity or community interest company", needsNumber: false },
  { id: "public-body", label: "Public body or local authority", needsNumber: false },
];
export const orgTypes: { id: OrgType; label: string; body: string }[] = [
  { id: "contractor", label: "Security contractor", body: "You supply security staff to clients." },
  { id: "in-house", label: "In-house security team", body: "You protect your own organisation's sites." },
  { id: "events", label: "Events and crowd management", body: "Stewarding and security for events and venues." },
  { id: "venue", label: "Venue or licensed premises", body: "Stadiums, arenas, bars and nightlife." },
  { id: "facilities", label: "Facilities management", body: "Integrated FM with front-of-house and security." },
  { id: "medical", label: "Event medical provider", body: "First aid and medical cover." },
  { id: "public-sector", label: "Public sector or community safety", body: "Wardens, local authority and community safety teams." },
];
export const serviceOptions = [
  { id: "static-guarding", label: "Static guarding" },
  { id: "door-supervision", label: "Door supervision" },
  { id: "event-security", label: "Event security and stewarding" },
  { id: "mobile-patrol", label: "Mobile patrols" },
  { id: "keyholding", label: "Keyholding and alarm response" },
  { id: "cctv", label: "CCTV and remote monitoring" },
  { id: "retail", label: "Retail loss prevention" },
  { id: "close-protection", label: "Close protection" },
  { id: "concierge", label: "Concierge and reception" },
  { id: "medical", label: "First aid and medical cover" },
  { id: "consultancy", label: "Risk and safety consultancy" },
] as const;
export const acsLabel: Record<AcsStatus, string> = { approved: "Approved contractor", "working-towards": "Working towards approval", "not-approved": "Not approved", "not-applicable": "Not applicable (in-house team)" };
export const headcountBands = ["1-10", "11-50", "51-250", "251-1000", "1000+"];
export const regionLabels: Record<Jurisdiction, string> = { scotland: "Scotland", england: "England", wales: "Wales", "northern-ireland": "Northern Ireland", ireland: "Ireland" };
export const vettingStandards = ["BS 7858", "BS 7858 and BPSS", "Garda vetting", "Own screening policy"];
export const reminderOptions = [30, 60, 90];
export const licenceOptions: Record<Country, string[]> = {
  GB: ["Security Guarding", "Door Supervision", "Public Space Surveillance (CCTV)", "Close Protection", "Cash and Valuables in Transit", "Key Holding", "Vehicle Immobilisation"],
  IE: ["Door Supervisor", "Security Guard (Static)", "Event Security", "Monitoring Centre", "Alarm Installer", "Cash in Transit", "Private Security Services Employer"],
};
export const trainingOptions = ["Annual refresher", "Emergency First Aid at Work", "First Aid at Work", "ACT Awareness", "ACT Security", "Conflict management", "Physical intervention", "Fire marshal", "Lone working", "Safeguarding", "Data protection", "Body-worn video"];
export const inviteRoles: { id: string; label: string; body: string }[] = [
  { id: "org-admin", label: "Administrator", body: "Full control of settings, users and billing." },
  { id: "operations-director", label: "Operations director", body: "Oversight of every site and team." },
  { id: "ops-manager", label: "Operations manager", body: "Runs day-to-day operations and approvals." },
  { id: "site-manager", label: "Site manager", body: "Manages their own sites." },
  { id: "supervisor", label: "Supervisor", body: "Leads officers on shift and approves reports." },
  { id: "control-operator", label: "Control room operator", body: "Monitors the live board and dispatches." },
  { id: "scheduler", label: "Scheduler", body: "Builds rosters and fills shifts." },
  { id: "hr-manager", label: "HR manager", body: "Employee records, contracts and absence." },
  { id: "compliance-officer", label: "Compliance officer", body: "Licences, vetting and training." },
  { id: "payroll-officer", label: "Payroll officer", body: "Timesheets, pay rates and exports." },
  { id: "security-officer", label: "Security officer", body: "Field app: shifts, patrols and reports." },
  { id: "door-supervisor", label: "Door supervisor", body: "Field app for licensed premises." },
  { id: "event-steward", label: "Event steward", body: "Field app for event duties." },
];

export const regulatorFor = (country: Country) => (country === "IE" ? { id: "PSA", name: "Private Security Authority" } : { id: "SIA", name: "Security Industry Authority" });

const trim = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const emailOk = (value: string) => emailPattern.test(value.trim());

/** Companies House numbers (8 digits, or a 2-letter prefix and 6 digits) and Irish CRO numbers (up to 6 digits). */
export function companyNumberProblem(country: Country, value: string): string | null {
  const raw = value.replace(/\s+/g, "").toUpperCase();
  if (!raw) return "Enter your company registration number.";
  if (country === "IE") return /^\d{1,6}$/.test(raw) ? null : "Enter your CRO number: up to 6 digits.";
  return /^(\d{8}|(SC|NI|OC|SO|NC|LP|SL|NL|R0|FC|SF|NF|IP|SP|RS|SR|RC|NP|NO|CE|CS|SA|SE|IC|SG|GE|GS|ZC)\d{6})$/.test(raw) ? null : "Enter a Companies House number: 8 digits, or 2 letters and 6 digits (for example SC123456).";
}
export function postcodeProblem(country: Country, value: string): string | null {
  const raw = value.trim().toUpperCase();
  if (!raw) return country === "IE" ? "Enter the Eircode." : "Enter the postcode.";
  if (country === "IE") return /^(D6W|[AC-FHKNPRTV-Y]\d{2})\s?[0-9AC-FHKNPRTV-Y]{4}$/.test(raw) ? null : "Enter a valid Eircode, for example D02 X285.";
  return /^(GIR\s?0AA|[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2})$/.test(raw) ? null : "Enter a valid UK postcode, for example G1 2FF.";
}
export function vatProblem(country: Country, value: string): string | null {
  const raw = value.replace(/\s+/g, "").toUpperCase();
  if (!raw) return null;
  if (country === "IE") return /^(IE)?(\d{7}[A-W][A-I]?|\d[A-Z+*]\d{5}[A-W])$/.test(raw) ? null : "Enter a valid Irish VAT number, for example IE1234567T.";
  return /^(GB)?(\d{9}|\d{12})$/.test(raw) ? null : "Enter a valid UK VAT number: 9 digits, optionally starting GB.";
}
export function phoneProblem(value: string, required = true): string | null {
  const raw = value.trim();
  if (!raw) return required ? "Enter a phone number." : null;
  if (!/^\+?[\d\s()-]+$/.test(raw)) return "Use digits, spaces and an optional + only.";
  const digits = raw.replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 15 ? null : "Enter a full phone number, including the area code.";
}
const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
export const shiftHours = (start: string, end: string) => {
  if (!timePattern.test(start) || !timePattern.test(end)) return 0;
  const [a, b] = [start, end].map((time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3)));
  return ((b - a + 1440) % 1440 || 1440) / 60;
};
const moneyOk = (value: string) => /^\d{1,4}(\.\d{1,2})?$/.test(value.trim());
const between = (value: unknown, lo: number, hi: number) => typeof value === "number" && Number.isFinite(value) && value >= lo && value <= hi;

export function emptyProfile(): OnboardingProfile {
  return {
    company: { legalName: "", tradingName: "", companyType: "", country: "GB", companyNumber: "", vatNumber: "", address: { line1: "", line2: "", town: "", county: "", postcode: "" }, phone: "", website: "" },
    services: { orgType: "", services: [], headcount: "", regions: [] },
    compliance: { acsStatus: "", acsReference: "", psaLicence: "", licenceTypes: [], vettingStandard: "", rightToWork: true, licenceReminderDays: 60, trainingCourses: ["Annual refresher", "Emergency First Aid at Work", "ACT Awareness"], insurer: "", publicLiabilityCover: "", insuranceRenewal: "" },
    contacts: { primary: { name: "", role: "", email: "", phone: "" }, operations: { name: "", role: "Control room", email: "", phone: "" }, billingEmail: "", dataProtection: { name: "", email: "" }, icoNumber: "" },
    sites: { clients: [], sites: [] },
    operations: { timezone: "Europe/London", weekStart: "Monday", shiftPatterns: [{ name: "Days", kind: "Day", start: "07:00", end: "19:00", days: [...days] }, { name: "Nights", kind: "Night", start: "19:00", end: "07:00", days: [...days] }], hourlyRate: "", overtimeAfterHours: 48, overtimeMultiplier: 1.5, nightPremium: "", maxShiftHours: 12, minRestHours: 11, weeklyHoursLimit: 48, trackOptOuts: true, loneWorkerMinutes: 60 },
    modules: { apps: [] },
    team: { invites: [], requireMfa: false, sessionHours: 8 },
  };
}

/** Fills any gaps in a stored profile so older drafts keep working when fields are added. */
export function normaliseProfile(raw: unknown): OnboardingProfile {
  const base = emptyProfile();
  const value = (raw && typeof raw === "object" ? raw : {}) as Partial<OnboardingProfile>;
  const merge = <T extends object>(a: T, b: unknown): T => (b && typeof b === "object" && !Array.isArray(b) ? { ...a, ...(b as Partial<T>) } : a);
  const out = {} as OnboardingProfile;
  for (const key of Object.keys(base) as (keyof OnboardingProfile)[]) (out as Record<string, unknown>)[key] = merge(base[key], value[key]);
  out.company.address = merge(base.company.address, value.company?.address);
  out.contacts.primary = merge(base.contacts.primary, value.contacts?.primary);
  out.contacts.operations = merge(base.contacts.operations, value.contacts?.operations);
  out.contacts.dataProtection = merge(base.contacts.dataProtection, value.contacts?.dataProtection);
  return out;
}

/** A first profile from what signup already knows. */
export function seedProfile(seed: { organizationName: string; userName: string; email: string; sites: { id: string; name: string; code: string; address?: string | null; jurisdiction?: string | null }[] }): OnboardingProfile {
  const profile = emptyProfile();
  profile.company.tradingName = seed.organizationName;
  profile.contacts.primary = { name: seed.userName, role: "Managing director", email: seed.email, phone: "" };
  profile.sites.sites = seed.sites.map((site) => ({ id: site.id, name: site.name, code: site.code, client: "", address: site.address ?? "", postcode: "", jurisdiction: (siteJurisdictions.includes(site.jurisdiction as SiteJurisdiction) ? site.jurisdiction : "scotland") as SiteJurisdiction }));
  return profile;
}

export function environmentFor(profile: OnboardingProfile): string {
  const { orgType, services } = profile.services;
  const has = (id: string) => services.includes(id);
  if (orgType === "events" || (has("event-security") && services.length <= 2)) return "events";
  if (orgType === "venue" || (has("door-supervision") && services.length === 1)) return "door";
  if (orgType === "facilities") return "facilities";
  if (orgType === "medical") return "medical-provision";
  if (orgType === "public-sector") return "community-safety";
  if (has("retail") && services.length === 1) return "retail";
  if ((has("mobile-patrol") || has("keyholding")) && !has("static-guarding")) return "mobile-patrol";
  return "security-operations";
}

/** Suggested modules from the type of organisation and the services offered. Administration is always on. */
export function recommendedApps(profile: OnboardingProfile): string[] {
  const { orgType, services, headcount } = profile.services;
  const has = (id: string) => services.includes(id);
  const apps = new Set(["operations", "command", "communications", "workforce", "compliance", "hr", "documents", "admin"]);
  if (has("mobile-patrol") || has("keyholding") || has("static-guarding")) apps.add("patrols");
  if (has("retail") || has("door-supervision") || has("event-security") || orgType === "venue") { apps.add("intelligence"); apps.add("evidence"); }
  if (has("cctv")) apps.add("evidence");
  if (orgType === "contractor" || orgType === "events" || orgType === "facilities" || orgType === "medical") { apps.add("clients"); apps.add("portal"); apps.add("recruitment"); apps.add("payroll"); }
  if (headcount && headcount !== "1-10") { apps.add("analytics"); apps.add("assets"); }
  return [...apps];
}

const pushIf = (errors: StepErrors, key: string, problem: string | null | false | undefined) => { if (problem) errors[key] = problem; };

export function validateOnboardingStep(step: OnboardingStep, profile: OnboardingProfile, options: { appIds?: string[]; ownEmail?: string; twoFactorEnabled?: boolean } = {}): StepErrors {
  const e: StepErrors = {};
  if (step === "company") {
    const c = profile.company;
    pushIf(e, "company.legalName", trim(c.legalName).length < 2 && "Enter the registered legal name.");
    pushIf(e, "company.tradingName", trim(c.tradingName).length < 2 && "Enter the name your clients and staff know you by.");
    pushIf(e, "company.companyType", !companyTypes.some((type) => type.id === c.companyType) && "Choose your type of organisation.");
    pushIf(e, "company.country", !["GB", "IE"].includes(c.country) && "Choose where the company is registered.");
    if (companyTypes.find((type) => type.id === c.companyType)?.needsNumber) pushIf(e, "company.companyNumber", companyNumberProblem(c.country, c.companyNumber));
    pushIf(e, "company.vatNumber", vatProblem(c.country, c.vatNumber));
    pushIf(e, "company.address.line1", trim(c.address.line1).length < 3 && "Enter the first line of the registered address.");
    pushIf(e, "company.address.town", trim(c.address.town).length < 2 && "Enter the town or city.");
    pushIf(e, "company.address.postcode", postcodeProblem(c.country, c.address.postcode));
    pushIf(e, "company.phone", phoneProblem(c.phone));
    pushIf(e, "company.website", trim(c.website) && !/^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(trim(c.website)) && "Enter a web address such as example.co.uk.");
  }
  if (step === "services") {
    const s = profile.services;
    pushIf(e, "services.orgType", !orgTypes.some((type) => type.id === s.orgType) && "Choose the option that best describes you.");
    pushIf(e, "services.services", !s.services.length && "Choose at least one service.");
    pushIf(e, "services.services", s.services.some((id) => !serviceOptions.some((option) => option.id === id)) && "Remove the unknown service.");
    pushIf(e, "services.headcount", !headcountBands.includes(s.headcount) && "Choose how many people you employ.");
    pushIf(e, "services.regions", !s.regions.length && "Choose at least one region.");
    pushIf(e, "services.regions", s.regions.some((region) => !(region in regionLabels)) && "Remove the unknown region.");
  }
  if (step === "compliance") {
    const c = profile.compliance;
    const country = profile.company.country;
    const supplier = ["contractor", "events", "medical"].includes(profile.services.orgType);
    if (country === "GB") {
      pushIf(e, "compliance.acsStatus", !["approved", "working-towards", "not-approved", "not-applicable"].includes(c.acsStatus) && "Choose your approved contractor status.");
      pushIf(e, "compliance.acsReference", c.acsStatus === "approved" && trim(c.acsReference).length < 3 && "Enter your approved contractor reference.");
    } else if (supplier) pushIf(e, "compliance.psaLicence", !/^\d{3,8}$/.test(trim(c.psaLicence)) && "Enter your PSA licence number (digits only).");
    pushIf(e, "compliance.licenceTypes", !c.licenceTypes.length && "Choose the licences your staff need.");
    pushIf(e, "compliance.licenceTypes", c.licenceTypes.some((item) => !licenceOptions[country].includes(item)) && "Remove licences from the other jurisdiction.");
    pushIf(e, "compliance.vettingStandard", !vettingStandards.includes(c.vettingStandard) && "Choose your screening standard.");
    pushIf(e, "compliance.licenceReminderDays", !reminderOptions.includes(c.licenceReminderDays) && "Choose when to be reminded.");
    pushIf(e, "compliance.trainingCourses", c.trainingCourses.length > 30 && "Choose up to 30 courses.");
    pushIf(e, "compliance.publicLiabilityCover", trim(c.publicLiabilityCover) && !/^\d{1,3}(,?\d{3})*(\.\d{2})?$/.test(trim(c.publicLiabilityCover).replace(/^[£€]/, "")) && "Enter the amount, for example 10,000,000.");
    pushIf(e, "compliance.insuranceRenewal", trim(c.insuranceRenewal) && !/^\d{4}-\d{2}-\d{2}$/.test(c.insuranceRenewal) && "Enter a valid date.");
  }
  if (step === "contacts") {
    const c = profile.contacts;
    pushIf(e, "contacts.primary.name", trim(c.primary.name).length < 2 && "Enter the main contact's name.");
    pushIf(e, "contacts.primary.email", !emailOk(c.primary.email) && "Enter a valid email address.");
    pushIf(e, "contacts.primary.phone", phoneProblem(c.primary.phone));
    pushIf(e, "contacts.operations.phone", phoneProblem(c.operations.phone) && "Enter the 24-hour control or duty manager number.");
    pushIf(e, "contacts.operations.email", trim(c.operations.email) && !emailOk(c.operations.email) && "Enter a valid email address.");
    pushIf(e, "contacts.billingEmail", trim(c.billingEmail) && !emailOk(c.billingEmail) && "Enter a valid email address.");
    pushIf(e, "contacts.dataProtection.email", trim(c.dataProtection.email) && !emailOk(c.dataProtection.email) && "Enter a valid email address.");
    pushIf(e, "contacts.icoNumber", trim(c.icoNumber) && !/^(Z[A-Z0-9]{7}|[A-Z]{2}\d{6}|\d{8})$/i.test(trim(c.icoNumber)) && "ICO registration numbers look like ZA123456.");
  }
  if (step === "sites") {
    const { clients, sites } = profile.sites;
    const clientNames = clients.map((client) => trim(client.name).toLowerCase());
    clients.forEach((client, index) => {
      pushIf(e, `sites.clients.${index}.name`, trim(client.name).length < 2 && "Enter the client's name.");
      pushIf(e, `sites.clients.${index}.name`, clientNames.indexOf(trim(client.name).toLowerCase()) !== index && "This client is already listed.");
    });
    pushIf(e, "sites.sites", !sites.length && "Add at least one site.");
    pushIf(e, "sites.sites", sites.length > 100 && "Add up to 100 sites here. Import the rest later.");
    const codes = sites.map((site) => trim(site.code).toUpperCase());
    sites.forEach((site, index) => {
      pushIf(e, `sites.sites.${index}.name`, trim(site.name).length < 2 && "Enter the site name.");
      pushIf(e, `sites.sites.${index}.code`, !/^[A-Z0-9-]{2,12}$/.test(codes[index]) ? "Use 2 to 12 capital letters, numbers or hyphens." : codes.indexOf(codes[index]) !== index && "Each site needs its own code.");
      pushIf(e, `sites.sites.${index}.client`, trim(site.client) && !clientNames.includes(trim(site.client).toLowerCase()) && "Choose a client from your list.");
      pushIf(e, `sites.sites.${index}.jurisdiction`, !siteJurisdictions.includes(site.jurisdiction) && "Choose the jurisdiction.");
      pushIf(e, `sites.sites.${index}.postcode`, trim(site.postcode) && postcodeProblem("GB", site.postcode) && (profile.company.country !== "IE" || postcodeProblem("IE", site.postcode)) ? (profile.company.country === "IE" ? "Enter a valid postcode or Eircode." : "Enter a valid UK postcode, for example G1 2FF.") : null);
    });
  }
  if (step === "operations") {
    const o = profile.operations;
    pushIf(e, "operations.timezone", !["Europe/London", "Europe/Dublin"].includes(o.timezone) && "Choose a time zone.");
    pushIf(e, "operations.shiftPatterns", !o.shiftPatterns.length && "Add at least one shift pattern.");
    o.shiftPatterns.forEach((pattern, index) => {
      pushIf(e, `operations.shiftPatterns.${index}.name`, trim(pattern.name).length < 2 && "Name this pattern.");
      pushIf(e, `operations.shiftPatterns.${index}.start`, !timePattern.test(pattern.start) && "Enter a start time.");
      pushIf(e, `operations.shiftPatterns.${index}.end`, !timePattern.test(pattern.end) && "Enter an end time.");
      pushIf(e, `operations.shiftPatterns.${index}.end`, timePattern.test(pattern.start) && timePattern.test(pattern.end) && shiftHours(pattern.start, pattern.end) > o.maxShiftHours && `This is longer than your ${o.maxShiftHours}-hour maximum shift.`);
      pushIf(e, `operations.shiftPatterns.${index}.days`, !pattern.days.length && "Choose at least one day.");
    });
    pushIf(e, "operations.hourlyRate", trim(o.hourlyRate) && !moneyOk(o.hourlyRate) && "Enter an amount such as 12.75.");
    pushIf(e, "operations.nightPremium", trim(o.nightPremium) && !moneyOk(o.nightPremium) && "Enter an amount such as 1.50.");
    pushIf(e, "operations.overtimeAfterHours", !between(o.overtimeAfterHours, 8, 72) && "Enter between 8 and 72 hours.");
    pushIf(e, "operations.overtimeMultiplier", !between(o.overtimeMultiplier, 1, 3) && "Enter a multiplier between 1 and 3.");
    pushIf(e, "operations.maxShiftHours", !between(o.maxShiftHours, 4, 16) && "Enter between 4 and 16 hours.");
    pushIf(e, "operations.minRestHours", !between(o.minRestHours, 8, 24) && "Enter between 8 and 24 hours.");
    pushIf(e, "operations.weeklyHoursLimit", !between(o.weeklyHoursLimit, 8, 72) && "Enter between 8 and 72 hours.");
    pushIf(e, "operations.loneWorkerMinutes", !between(o.loneWorkerMinutes, 15, 240) && "Enter between 15 and 240 minutes.");
  }
  if (step === "modules") {
    pushIf(e, "modules.apps", !profile.modules.apps.length && "Choose at least one module.");
    pushIf(e, "modules.apps", options.appIds && profile.modules.apps.some((id) => !options.appIds!.includes(id)) && "Remove the unknown module.");
  }
  if (step === "team") {
    const t = profile.team;
    const seen = new Set<string>();
    const siteCodes = profile.sites.sites.map((site) => trim(site.code).toUpperCase());
    pushIf(e, "team.invites", t.invites.length > 50 && "Invite up to 50 people here. Invite more later from Administration.");
    t.invites.forEach((invite, index) => {
      const email = trim(invite.email).toLowerCase();
      pushIf(e, `team.invites.${index}.email`, !emailOk(email) ? "Enter a valid email address." : seen.has(email) ? "This person is already on the list." : options.ownEmail && email === options.ownEmail.toLowerCase() && "You already have an account.");
      seen.add(email);
      pushIf(e, `team.invites.${index}.roleId`, !inviteRoles.some((role) => role.id === invite.roleId) && "Choose a role.");
      pushIf(e, `team.invites.${index}.siteCodes`, invite.siteCodes.some((code) => !siteCodes.includes(code)) && "Choose sites from your list.");
    });
    pushIf(e, "team.requireMfa", t.requireMfa && options.twoFactorEnabled === false && "Turn on two-factor for your own account first (Account security).");
    pushIf(e, "team.sessionHours", !between(t.sessionHours, 1, 8) && "Choose between 1 and 8 hours.");
  }
  return e;
}

/** The first step with a problem, so the review step can send people straight to it. */
export function firstIncompleteStep(profile: OnboardingProfile, options: Parameters<typeof validateOnboardingStep>[2] = {}): OnboardingStep | null {
  for (const step of onboardingSteps) if (step !== "review" && Object.keys(validateOnboardingStep(step, profile, options)).length) return step;
  return null;
}

export function progressOf(completed: string[]) {
  const done = onboardingSteps.filter((step) => step !== "review" && completed.includes(step)).length;
  return Math.round((done / (onboardingSteps.length - 1)) * 100);
}

export type LaunchStatus = { onboardingComplete: boolean; sites: number; members: number; invites: number; hasPin: boolean; twoFactor: boolean; emailConfigured: boolean; requireMfa: boolean };
export type LaunchItem = { id: string; title: string; body: string; done: boolean; action: "onboarding" | "pin" | "security" | "users" | "sites" | "email" };
export function launchChecklist(status: LaunchStatus): LaunchItem[] {
  return [
    { id: "setup", title: "Finish company setup", body: "Company details, compliance, operations and modules.", done: status.onboardingComplete, action: "onboarding" },
    { id: "two-factor", title: "Protect your account with two-factor", body: "Administrators should always use an authenticator.", done: status.twoFactor, action: "security" },
    { id: "pin", title: "Set your approval PIN", body: "Needed to invite people and approve sensitive changes.", done: status.hasPin, action: "pin" },
    { id: "sites", title: "Add your sites", body: "Every site your team works at, with its client.", done: status.sites > 0, action: "sites" },
    { id: "team", title: "Invite your team", body: "Managers first, then officers.", done: status.members > 1 || status.invites > 0, action: "users" },
    { id: "require-mfa", title: "Require two-factor for everyone", body: "Recommended before you invite officers.", done: status.requireMfa, action: "security" },
    { id: "email", title: "Connect email sending", body: "So invitations and witness links arrive by email.", done: status.emailConfigured, action: "email" },
  ];
}
