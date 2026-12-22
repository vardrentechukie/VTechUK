import type { AppId } from "../config/suite/types";
import type { Capability, RoleId } from "../config/roles";

/** Only named delegated and clinical roles retain the existing specialist workspace.
 * Coarse "officer" is also used by office roles, so it is not enough on its own.
 * An unrecognised or missing role is restricted rather than treated as management.
 */
const delegated: ReadonlySet<string> = new Set<RoleId>([
  "supervisor", "ops-manager", "operations-director", "regional-manager", "site-manager",
  "control-operator", "dispatcher", "clinical-lead", "first-aider", "medical-responder", "paramedic",
  "hr-manager", "scheduler", "payroll-officer", "recruiter", "compliance-officer",
  "intelligence-reviewer", "investigator",
]);

export function isFrontlineAccount(membershipRole: string, roleId?: string | null) {
  if (membershipRole === "admin" || membershipRole === "supervisor" || membershipRole === "controller") return false;
  return !delegated.has(roleId ?? "");
}

/** An officer keeps capabilities needed to perform their own field duties, not
 * management, intelligence browsing or organisation-wide reporting. A saved
 * role configuration or individual capability grant cannot widen this ceiling.
 */
const frontlineCaps: ReadonlySet<string> = new Set<Capability>([
  "ops.core", "safety", "security.ops", "events", "medical.firstaid", "evidence",
]);
export const frontlineCapabilities = (capabilities: readonly string[]) => capabilities.filter((cap) => frontlineCaps.has(cap));

const sections: Partial<Record<AppId, readonly string[]>> = {
  operations: ["incidents", "occurrence", "notebook", "statements"],
  communications: ["messages"],
  patrols: ["runs"],
  documents: ["instructions"],
  workplace: ["shifts", "claim", "leave", "absence", "timesheets", "payslips", "oldpay", "attendance", "swaps", "expenses", "training", "licences", "requests", "reviews", "read", "profile"],
};
export const frontlineAppAllowed = (app: string) => Object.hasOwn(sections, app);
export const frontlineSectionAllowed = (app: string, section: string) =>
  frontlineAppAllowed(app) && !!sections[app as AppId]?.includes(section);

/** Generic collection access must be constrained separately from navigation.
 * Field patrols and welfare use their existing ownership-checked dedicated actions.
 * Personal employment records remain available through self-service only.
 */
const personalCollections = new Set([
  "shifts", "attendance", "timesheets", "leave-requests", "absences", "payslips", "shift-swaps",
  "expenses", "training-records", "licences", "hr-requests", "performance-reviews",
  "policy-acknowledgements",
]);
const publishedCollections = new Set(["assignment-instructions", "policies"]);
export const frontlineCollectionAllowed = (collection: string) => personalCollections.has(collection) || publishedCollections.has(collection);
export const frontlineCollectionScope = (collection: string) =>
  personalCollections.has(collection) ? "own" : publishedCollections.has(collection) ? "published" : "denied";
export const frontlineCollectionCanCreate = (collection: string) => personalCollections.has(collection) && collection !== "timesheets";

/** The API is deny-by-default for restricted users. Generic record reads and
 * edits are additionally checked against the collection and record owner.
 */
const actions = new Set([
  "suite.apps", "suite.list", "suite.get", "suite.create", "suite.update", "suite.transition",
  "announcements.list", "announcements.dismiss", "employees.get", "calendar.mine",
  "workforce.respond", "workforce.openShifts", "workforce.claim",
  "attendance.mine", "attendance.clockIn", "attendance.clockOut",
  "duty.mine", "duty.checkCall", "patrols.available", "patrols.start", "patrols.scan", "patrols.finish",
  "safety.mine", "safety.start", "safety.checkIn", "safety.overdue", "safety.assist",
  "hr.leaveBalance", "hr.myReviews", "hr.selfAssessment", "hr.acknowledgeReview",
  "hr.myPolicies", "hr.acknowledgePolicy", "payslips.mine", "payslips.get",
]);
export const frontlineSuiteActionAllowed = (action: string) => actions.has(action);

/** Site occurrence books and published documents are shared operational resources.
 * Other report collections are personal. This applies to the legacy bulk loader
 * as well as requests for individual records.
 */
const sharedRecords = new Set(["occurrences", "documents"]);
const ownRecords = new Set(["notebook", "submissions", "registers", "notifications", "sync", "evidenceLinks", "medical"]);
export function frontlineOperationalRecordAllowed(type: string, payload: Record<string, unknown>, own: boolean) {
  if (sharedRecords.has(type)) return true;
  if (type === "submissions" && payload.templateId === "shift-handover" && typeof payload.siteId === "string") return true;
  return ownRecords.has(type) && own;
}
