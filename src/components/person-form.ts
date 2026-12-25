import { personalGrants, roleLabel, roles } from "@/domain/access";
import type { PersonRow } from "@/server/admin";
import type { FieldSpec } from "./form";
export const personFields = (sites: { id: string; name: string }[], x?: PersonRow): FieldSpec[] => [
  { name: "displayName", label: "Full name", required: true, value: x?.display_name }, { name: "jobTitle", label: "Job title", value: x?.job_title }, { name: "employeeNo", label: "Payroll number", value: x?.employee_no, hint: "The number your payroll provider knows them by." }, { name: "role", label: "Role", type: "select", required: true, value: x?.role ?? "officer", options: roles.map((r) => ({ value: r, label: roleLabel[r] })) },
  { name: "siteIds", label: "Sites they cover", type: "checks", options: sites.map((s) => ({ value: s.id, label: s.name })), value: x?.site_ids ?? [], hint: "Administrators see every site." }, { name: "capabilities", label: "Extra access", type: "checks", options: personalGrants.map(([value, label]) => ({ value, label })), value: x?.capabilities ?? [], hint: "Medical records and intelligence are never part of a role. Give them by name. A second administrator has to agree." },
  { name: "team", label: "Team", value: x?.team, hint: "For filtering the rota, such as Red team or Days." }, { name: "startsOn", label: "First day of work", type: "date", value: x?.starts_on ?? undefined }, { name: "endsOn", label: "Last day of work", type: "date", value: x?.ends_on ?? undefined, hint: "The rota refuses shifts outside these dates." },
  { name: "optedOutOn", label: "48-hour opt-out signed on", type: "date", value: x?.opted_out_on ?? undefined, hint: "Only if they have signed one. Guards on vehicles carrying valuables cannot opt out." },
];
