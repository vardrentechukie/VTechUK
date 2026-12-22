/** Vardren's own operational coding framework. These are product design decisions, not official police or legal standards. */
export type Code = { code: string; label: string; note?: string };
const list = (rows: [string, string][]): Code[] => rows.map(([code, label]) => ({ code, label }));

export const referencePrefixes: Code[] = list([
  ["INC", "Incident report"], ["DOB", "Daily occurrence book"], ["PNB", "Personal notebook"], ["INT", "Intelligence report"], ["ALT", "Operational alert"],
  ["EMG", "Emergency activation"], ["MED", "Medical report"], ["WST", "Witness statement"], ["EVD", "Evidence item"], ["CAD", "Dispatch task"],
  ["PAT", "Patrol record"], ["WEL", "Welfare check"], ["BRF", "Operational briefing"], ["CAS", "Investigation case"], ["REQ", "Client request"],
  ["FRM", "Custom form submission"], ["EXC", "Exclusion notice"], ["LPR", "Lost property record"], ["FPR", "Found property record"], ["HOV", "Shift handover"],
  ["COM", "Communications export"], ["EXP", "Disclosure package"],
]);
export type RecordType = string;

export const incidentCategories: Code[] = list([
  ["CRM", "Crime-related incident"], ["ASB", "Antisocial behaviour"], ["SEC", "Security incident"], ["MED", "Medical incident"], ["HSE", "Health and safety"],
  ["FIR", "Fire-related incident"], ["WEL", "Welfare concern"], ["ACC", "Accident"], ["TRF", "Traffic and transport"], ["FAC", "Facilities and maintenance"],
  ["PRP", "Property-related incident"], ["SAF", "Safeguarding"], ["OPS", "General operational incident"], ["SUS", "Suspicious activity"], ["ALM", "Alarm activation"],
]);
export const classifications: Record<string, Code[]> = {
  CRM: list([["CRM-001", "Suspected shoplifting"], ["CRM-002", "Attempted theft"], ["CRM-003", "Other theft"], ["CRM-004", "Suspected fraud"], ["CRM-005", "Reported assault"], ["CRM-006", "Threatening behaviour"], ["CRM-007", "Criminal damage"], ["CRM-008", "Robbery"], ["CRM-009", "Suspected burglary"], ["CRM-010", "Suspected drug-related incident"], ["CRM-011", "Harassment"], ["CRM-012", "Suspected weapons-related incident"]]),
  SEC: list([["SEC-001", "Unauthorised access"], ["SEC-002", "Trespass"], ["SEC-003", "Refusal to leave premises"], ["SEC-004", "Exclusion notice breach"], ["SEC-005", "Suspicious person"], ["SEC-006", "Suspicious vehicle"], ["SEC-007", "Security equipment failure"], ["SEC-008", "Access control failure"], ["SEC-009", "Perimeter breach"], ["SEC-010", "Missing keys"]]),
  MED: list([["MED-001", "Minor injury"], ["MED-002", "Major injury"], ["MED-003", "Unconscious casualty"], ["MED-004", "Breathing difficulty"], ["MED-005", "Suspected cardiac emergency"], ["MED-006", "Fall"], ["MED-007", "Suspected intoxication"], ["MED-008", "Medical episode"], ["MED-009", "Mental health concern"], ["MED-010", "General first aid"]]),
};
export const classificationNote = "Classifications describe reported or observed circumstances. They do not determine guilt or make a medical diagnosis.";

export const priorities: (Code & { name: string })[] = [
  { code: "P1", name: "Critical", label: "Immediate threat to life or serious harm." },
  { code: "P2", name: "High", label: "Urgent operational response required." },
  { code: "P3", name: "Medium", label: "Requires attention but no immediate serious threat." },
  { code: "P4", name: "Low", label: "Routine incident requiring action." },
  { code: "P5", name: "Information", label: "Recorded for information or awareness only." },
];
export const priorityNote = "Vardren never delays contacting emergency services while waiting for an internal acknowledgement.";

export const officerStatuses: Code[] = list([
  ["ST00", "Off duty"], ["ST01", "On duty – available"], ["ST02", "On duty – unavailable"], ["ST03", "Assigned to incident"], ["ST04", "En route"], ["ST05", "On scene"],
  ["ST06", "Dealing with incident"], ["ST07", "Incident completed"], ["ST08", "On patrol"], ["ST09", "On authorised break"], ["ST10", "At designated post"],
  ["ST11", "Assistance requested"], ["ST12", "Emergency activated"], ["ST13", "Welfare check overdue"], ["ST14", "Temporarily out of service"], ["ST15", "Returning to post"],
]);
export const occurrenceEntryTypes: Code[] = list([
  ["DOB-01", "On duty"], ["DOB-02", "Off duty"], ["DOB-03", "Patrol commenced"], ["DOB-04", "Patrol completed"], ["DOB-05", "Incident recorded"], ["DOB-06", "Visitor attendance"],
  ["DOB-07", "Contractor attendance"], ["DOB-08", "Key movement"], ["DOB-09", "Alarm activation"], ["DOB-10", "Supervisor visit"], ["DOB-11", "Shift handover"],
  ["DOB-12", "Equipment fault"], ["DOB-13", "Police attendance"], ["DOB-14", "General observation"], ["DOB-15", "Correction or amendment"],
]);
export const intelligenceTypes: Code[] = list([
  ["INT-01", "Person-related intelligence"], ["INT-02", "Vehicle-related intelligence"], ["INT-03", "Location-related intelligence"], ["INT-04", "Organised crime concern"],
  ["INT-05", "Emerging crime trend"], ["INT-06", "Threat intelligence"], ["INT-07", "Event-related intelligence"], ["INT-08", "Operational information"], ["INT-09", "Suspicious activity"], ["INT-10", "Intelligence update"],
]);
export const sourceReliability: Code[] = list([["A", "Assessed as reliable"], ["B", "Reliability uncertain"], ["C", "Reliability concerns"], ["U", "Not yet assessed"]]);
export const informationAssessment: Code[] = list([["1", "Directly observed by the source"], ["2", "Independently corroborated"], ["3", "Indirect or uncorroborated information"], ["4", "Information disputed or contradicted"], ["U", "Not yet assessed"]]);
export const handlingRestrictions: Code[] = list([["H1", "Authorised operational staff"], ["H2", "Restricted to designated sites or teams"], ["H3", "Intelligence supervisors only"], ["H4", "External disclosure requires approval"], ["H5", "Named recipients only"]]);
export const intelligenceNote = "Vardren's own grading framework, inspired by established intelligence principles. It is not an official police standard.";
export const channelTypes: Code[] = list([["CH-DM", "Direct message"], ["CH-GRP", "Group conversation"], ["CH-SITE", "Site operations"], ["CH-CTRL", "Control room"], ["CH-INC", "Incident-specific"], ["CH-CAS", "Investigation-specific"], ["CH-BRF", "Briefings"], ["CH-CLI", "Client communications"]]);
export const messageTypes: Code[] = list([["MSG", "Standard message"], ["INF", "Information"], ["INS", "Operational instruction"], ["ACK", "Acknowledgement required"], ["BRD", "Organisation broadcast"], ["URG", "Urgent message"], ["WEL", "Welfare request"], ["EMG", "Emergency alert"]]);
export const dispatchStatuses: Code[] = list([["CAD-00", "Call received"], ["CAD-01", "Awaiting assignment"], ["CAD-02", "Officer assigned"], ["CAD-03", "Assignment acknowledged"], ["CAD-04", "Officer en route"], ["CAD-05", "Officer on scene"], ["CAD-06", "Incident being dealt with"], ["CAD-07", "Additional resources requested"], ["CAD-08", "External agency requested"], ["CAD-09", "Operationally resolved"], ["CAD-10", "Closed"], ["CAD-11", "Cancelled"]]);
export const medicalForms: Code[] = list([["MED-F01", "General first aid report"], ["MED-F02", "Patient report form"], ["MED-F03", "Accident and injury report"], ["MED-F04", "Ambulance handover"], ["MED-F05", "Treatment declined record"], ["MED-F06", "Medical equipment usage"], ["MED-F07", "Medical event summary"]]);
export const evidenceTypes: Code[] = list([["EVD-01", "Photograph"], ["EVD-02", "CCTV footage"], ["EVD-03", "Body-worn video"], ["EVD-04", "Audio recording"], ["EVD-05", "Document"], ["EVD-06", "Witness statement"], ["EVD-07", "Transaction record"], ["EVD-08", "Screenshot"], ["EVD-09", "Physical exhibit record"], ["EVD-10", "External evidence reference"]]);
export const custodySteps: Code[] = list([["Acquired", "Evidence obtained and source recorded"], ["Uploaded", "Original file securely stored"], ["Verified", "SHA-256 hash generated"], ["Associated", "Linked to incident or investigation"], ["Accessed", "Authorised access recorded"], ["Disclosed", "Recipient and disclosure details recorded"], ["Retained or disposed", "Retention decision documented"]]);
export const patrolOutcomes: Code[] = list([["PAT-C", "Completed"], ["PAT-P", "Partially completed"], ["PAT-M", "Missed"], ["PAT-I", "Interrupted by incident"], ["PAT-A", "Aborted"], ["PAT-E", "Exception authorised"]]);
export const alertTypes: Code[] = list([["EMG-01", "Officer assistance required"], ["EMG-02", "Immediate danger"], ["EMG-03", "Medical emergency"], ["EMG-04", "Threat to life"], ["EMG-05", "Lone worker emergency"], ["WEL-01", "Routine welfare check"], ["WEL-02", "Overdue welfare check"], ["WEL-03", "Failed contact"], ["WEL-04", "Welfare concern"]]);
export const exclusionStatuses: Code[] = list([["EXC-01", "Proposed"], ["EXC-02", "Awaiting approval"], ["EXC-03", "Approved"], ["EXC-04", "Notice served"], ["EXC-05", "Active"], ["EXC-06", "Suspended"], ["EXC-07", "Expired"], ["EXC-08", "Revoked"]]);
export const userRoles: Code[] = list([["PLT", "Vardren platform administrator"], ["ORG", "Organisation administrator"], ["DIR", "Operations director"], ["ROM", "Regional operations manager"], ["STM", "Site manager"], ["SUP", "Supervisor"], ["CTL", "Control room operator"], ["INT", "Intelligence reviewer"], ["INV", "Investigator"], ["MED", "Medical responder"], ["OFC", "Frontline officer"], ["CLI", "Client user"], ["AUD", "Authorised auditor"]]);
export const auditEvents: Code[] = list([["AUD-001", "Record created"], ["AUD-002", "Record viewed"], ["AUD-003", "Record updated"], ["AUD-004", "Record finalised"], ["AUD-005", "Amendment added"], ["AUD-006", "Record approved"], ["AUD-007", "Record rejected"], ["AUD-008", "Record exported"], ["AUD-009", "Record disclosed"], ["AUD-010", "Permission changed"], ["AUD-011", "Login successful"], ["AUD-012", "Login failed"], ["AUD-013", "Record reopened"], ["AUD-014", "Record voided"], ["AUD-015", "Authorised deletion"], ["AUD-016", "Legal hold applied"]]);

export const codeLibraries: { id: string; title: string; note?: string; rows: Code[] }[] = [
  { id: "references", title: "Reference prefixes", rows: referencePrefixes },
  { id: "categories", title: "Incident categories", rows: incidentCategories },
  ...Object.entries(classifications).map(([key, rows]) => ({ id: `class-${key}`, title: `${incidentCategories.find((c) => c.code === key)?.label} classifications`, note: classificationNote, rows })),
  { id: "priorities", title: "Incident priorities", note: priorityNote, rows: priorities.map((p) => ({ code: p.code, label: `${p.name}: ${p.label}` })) },
  { id: "status", title: "Officer status", rows: officerStatuses },
  { id: "dob", title: "Occurrence book entries", rows: occurrenceEntryTypes },
  { id: "intel", title: "Intelligence types", rows: intelligenceTypes },
  { id: "reliability", title: "Source reliability", note: intelligenceNote, rows: sourceReliability },
  { id: "assessment", title: "Information assessment", rows: informationAssessment },
  { id: "handling", title: "Handling restrictions", rows: handlingRestrictions },
  { id: "channels", title: "Chat channel types", rows: channelTypes },
  { id: "messages", title: "Chat message types", rows: messageTypes },
  { id: "dispatch", title: "Dispatch statuses", rows: dispatchStatuses },
  { id: "medical", title: "Medical forms", rows: medicalForms },
  { id: "evidence", title: "Evidence types", rows: evidenceTypes },
  { id: "custody", title: "Chain of custody", rows: custodySteps },
  { id: "patrol", title: "Patrol outcomes", rows: patrolOutcomes },
  { id: "alerts", title: "Emergency and welfare alerts", rows: alertTypes },
  { id: "exclusions", title: "Exclusion statuses", rows: exclusionStatuses },
  { id: "roles", title: "User roles", rows: userRoles },
  { id: "audit", title: "Audit events", rows: auditEvents },
];

/** TYPE-ORG-YEAR-SEQUENCE, for example INC-OCS-2026-000142. */
export const referencePattern = /^([A-Z]{3})-([A-Z0-9]{2,6})-(\d{4})-(\d{6,})$/;
export const organisationCode = (slug: string) => slug.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6).padEnd(2, "X");
export function formatReference(type: string, org: string, year: number, sequence: number) {
  if (!referencePrefixes.some((prefix) => prefix.code === type)) throw new Error("Unknown record type.");
  if (!Number.isInteger(sequence) || sequence < 1) throw new Error("Sequence must be a positive whole number.");
  return `${type}-${org}-${year}-${String(sequence).padStart(6, "0")}`;
}
export function parseReference(reference: string) {
  const match = referencePattern.exec(reference);
  if (!match || !referencePrefixes.some((prefix) => prefix.code === match[1])) return null;
  return { type: match[1], org: match[2], year: Number(match[3]), sequence: Number(match[4]) };
}
/** Vardren intelligence assessment, for example B3-H2. */
export const intelligenceGrade = (reliability: string, assessment: string, handling: string) => `${reliability}${assessment}-${handling}`;
export const isIntelligenceGrade = (value: string) => /^[ABCU][1-4U]-H[1-5]$/.test(value);
