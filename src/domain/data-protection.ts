import type { LegalEntity } from "../config/legal.ts";

/**
 * The data protection notice everyone sees and acknowledges on first sign-in, and again whenever a new version needs it.
 * Acknowledging is transparency and accountability (UK GDPR articles 5(2), 13 and 14): proof that each person was told. It is not consent,
 * and it is never the lawful basis for anything an employer does with a worker's information.
 * A draft in plain English, true to how the system works. It needs a solicitor or data protection adviser before anyone relies on it.
 */
export const CURRENT_NOTICE_VERSION = "2027.1";
export const CURRENT_DPIA_VERSION = "2027.1";

export type NoticeSection = { h: string; p: string[] };
export type Notice = { version: string; dpiaVersion: string; title: string; summary: string; sections: NoticeSection[]; custom: boolean; publishedAt: string | null };

export const notAConsent = "Acknowledging this notice records that you were told how your information is used. It is not consent, and it does not replace your contract of employment, or the legal reasons your employer has for handling health or criminal record information.";

export function baselineNotice(c: LegalEntity, organisation: string): Notice {
  return {
    version: CURRENT_NOTICE_VERSION, dpiaVersion: CURRENT_DPIA_VERSION, custom: false, publishedAt: null,
    title: "How your information is used in Vardren",
    summary: `${organisation} uses Vardren to run its security and facilities work. This explains what is recorded about you, why, who can see it, how long it is kept, and what you can ask for.`,
    sections: [
      { h: "Who is responsible", p: [`${organisation} decides what is recorded about its staff, applicants, clients, visitors and incidents, and why. It is the controller of that information.`, `${c.name} provides Vardren and handles that information only on ${organisation}'s instructions, as its processor. ${c.name} is the controller only for its own records: sign-in security, accounts and billing, and enquiries about the service.`] },
      { h: "What is recorded", p: [
        "Who you are and how to reach you: name, work email, phone, role, the sites you cover.",
        "Vetting under BS 7858: address and work history, references, right-to-work checks, SIA licence checks, and criminal record declarations. Only people who manage compliance can see these.",
        "Shifts and pay: hours, leave, absence, sick pay, pay rates. When a site asks for it, where you were when you clocked in, checked once against the site's location. Vardren does not follow your location during a shift.",
        "Lone working: the times you check in while working alone, so someone can come if you do not.",
        "Patrols and reports: checkpoint scans, occurrence book entries, handovers, incidents, and RIDDOR decisions.",
        "Medical and intelligence records are kept apart. Nobody sees them, administrators included, without a personal permission agreed by a second administrator, and intelligence opens only for a stated reason and a limited time.",
        "Facilities work: maintenance, work orders, permits to work, water readings, and the asbestos and COSHH registers.",
        "Messages, files and photos you send, after a virus check.",
        "If the client portal is used: clients see reports and checks for their own sites, with officers' names shortened. They never see medical or intelligence records.",
        "If Theo, the assistant, is switched on: your questions and its answers. It can only read what you can already see, it cannot change anything, and it never reads medical or intelligence records.",
      ] },
      { h: "Why, and on what legal basis", p: [
        "To run the work you are employed or engaged to do (contract), and to meet legal duties: right to work, SIA licensing, working time, health and safety, RIDDOR, tax and pay (legal obligation).",
        "To keep people and sites safe, check patrols were done, and keep the system secure (legitimate interests). Where that applies you can object, and it will be weighed.",
        "Health and criminal record information is handled only where employment, social security, health and safety or licensing law allows it, under the Data Protection Act 2018, schedule 1.",
        notAConsent,
      ] },
      { h: "Where it is kept, and who helps", p: [
        "In Google Cloud's London region (europe-west2), encrypted when stored and when sent.",
        "Emails go through Resend. Phone alerts go through Apple, Google or Mozilla's notification services, and carry only a short title and a link, never names or details.",
        "If Theo is switched on, questions are answered by Google's Vertex AI, under terms that do not allow it to learn from them.",
        "When you choose a password, only the first 5 characters of a fingerprint of it are checked against lists of leaked passwords. The password itself never leaves Vardren.",
      ] },
      { h: "How long it is kept", p: [`${organisation} chooses how long finished reports, messages and leavers' papers are kept, under its settings. Payroll records are kept as long as tax law needs. Statutory facilities records, such as asbestos and COSHH exposure, are kept for the periods the law sets, up to 40 years. Records of who acknowledged this notice are kept for at least six years.`] },
      { h: "Your rights", p: [
        `You can ask ${organisation} for a copy of your information, to correct it, to delete it, to limit how it is used, or object to it. It must answer within one month, and search in a reasonable and proportionate way.`,
        `If you are unhappy with how your information has been handled, you can complain to ${organisation}. It must acknowledge your complaint, look into it, and tell you the outcome.`,
        "You can also complain to the Information Commissioner's Office at ico.org.uk or on 0303 123 1113.",
      ] },
      { h: "About Vardren itself", p: [`${c.name}, company number ${c.companyNumber}, registered in ${c.registeredIn}, ${c.address}. ICO registration ${c.icoNumber}. Write to ${c.privacyEmail} about anything Vardren holds for its own purposes.`] },
    ],
  };
}

/** Whether someone must see the notice again. Nobody is asked twice for the same version. */
export function needsAcknowledgement(latestVersion: string, userAckVersion: string | null | undefined): boolean {
  return !userAckVersion || userAckVersion !== latestVersion;
}

export type BreachUrgency = { state: "reported" | "overdue" | "critical" | "urgent" | "open"; hoursLeft: number; text: string };
/** The 72 hours from becoming aware (UK GDPR article 33). Critical in the last 24, urgent from 48 hours left. */
export function breachUrgency(icoDeadlineAt: Date, now: Date, reportedAt: Date | null): BreachUrgency {
  const hoursLeft = Math.round(((+icoDeadlineAt - +now) / 3_600_000) * 10) / 10;
  if (reportedAt) return { state: "reported", hoursLeft, text: reportedAt <= icoDeadlineAt ? "Reported to the ICO in time" : "Reported to the ICO after the 72 hours" };
  if (hoursLeft <= 0) return { state: "overdue", hoursLeft, text: "The 72 hours have passed. Report now, and record why it was late." };
  if (hoursLeft <= 24) return { state: "critical", hoursLeft, text: `${Math.ceil(hoursLeft)} hours left to report to the ICO` };
  if (hoursLeft <= 48) return { state: "urgent", hoursLeft, text: `${Math.ceil(hoursLeft)} hours left to report to the ICO` };
  return { state: "open", hoursLeft, text: `${Math.ceil(hoursLeft)} hours left to decide and report` };
}

/** One calendar month for a request, stretched by any days the clock was stopped while identity or clarification was awaited. */
export function requestDue(receivedAt: Date, pausedDays = 0): Date {
  const d = new Date(receivedAt);
  const day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + 1);
  if (d.getUTCDate() < day) d.setUTCDate(0); // 31 January is due on the last day of February.
  return new Date(+d + pausedDays * 86_400_000);
}

export const requestKinds = { sar: "Subject access request", erasure: "Erasure", rectification: "Rectification", objection: "Objection", complaint: "Data protection complaint" } as const;
export const requestStatuses = { open: "Received", verifying_id: "Checking identity", searching: "Searching", redacting: "Redacting", responded: "Answered", closed: "Closed" } as const;
export const breachStatuses = { investigating: "Investigating", contained: "Contained", reported: "Reported", closed: "Closed" } as const;
export const breachSeverities = { low: "Low", medium: "Medium", high: "High", critical: "Critical" } as const;
export const dataCategories = ["Contact details", "Vetting and criminal record", "Right to work", "Health and medical", "Location", "Pay and bank", "Intelligence", "Incident reports", "Client information", "Sign-in details"] as const;

/** Who sees the data protection settings: administrators and office and control staff, never officers. */
export type DpAccess = "none" | "staff" | "registers" | "admin";
export function dpAccess(can: (c: string) => boolean): DpAccess {
  if (can("admin.manage")) return "admin";
  if (can("compliance.manage")) return "registers";
  if (can("ops.manage")) return "staff";
  return "none";
}
