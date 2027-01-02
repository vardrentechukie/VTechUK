/** Roles and capabilities. Pure rules. The server derives them from the people table, never from the browser. */
export const roles = ["officer", "supervisor", "controller", "administrator"] as const;
export type Role = (typeof roles)[number];
export const roleLabel: Record<Role, string> = { officer: "Officer", supervisor: "Supervisor", controller: "Controller", administrator: "Administrator" };

export const capabilities = [
  "record.create", "record.review", "record.amend", "live.read", "live.manage", "workforce.manage", "compliance.manage", "ops.manage",
  "intel.use", "medical.read", "evidence.manage", "documents.manage", "clients.manage", "payroll.manage", "reports.read", "admin.manage", "theo.use", "fm.manage",
] as const;
export type Capability = (typeof capabilities)[number];

const supervisor: Capability[] = ["record.create", "record.review", "record.amend", "live.read", "workforce.manage", "compliance.manage", "ops.manage", "evidence.manage", "documents.manage", "reports.read", "fm.manage"];
const grants: Record<Role, readonly Capability[]> = {
  officer: ["record.create"],
  supervisor,
  controller: ["record.create", "live.read", "live.manage", "ops.manage"],
  administrator: [...supervisor, "live.manage", "clients.manage", "payroll.manage", "admin.manage", "theo.use"],
};

/** Granted to a named person on top of their role. Medical and intelligence are never part of a role, administrators included. */
export const personalGrants = [
  ["medical.read", "Medical records"], ["intel.use", "Intelligence"], ["payroll.manage", "Payroll"], ["clients.manage", "Clients and contracts"], ["theo.use", "Theo"],
] as const satisfies readonly (readonly [Capability, string])[];

/** These need a second administrator to agree before anyone gets them. */
export const cleared: readonly string[] = ["medical.read", "intel.use"];

export function capabilitiesFor(role: Role, extra: readonly string[]): Set<Capability> {
  const allowed = new Set<string>(personalGrants.map(([c]) => c));
  return new Set<Capability>([...grants[role], ...(extra.filter((c) => allowed.has(c)) as Capability[])]);
}

/** Modules an organisation can have switched on. Anything not listed here is part of the core and always on. */
export const modules = [
  ["people", "People"], ["compliance", "Compliance"], ["intelligence", "Intelligence"], ["evidence", "Evidence"], ["documents", "Documents"],
  ["clients", "Clients"], ["payroll", "Payroll"], ["theo", "Theo"], ["fm", "Facilities management"],
] as const;
export type ModuleId = (typeof modules)[number][0];
export const homeFor = (role: Role) => (role === "officer" ? "/field" : role === "controller" ? "/control" : "/office");

/**
 * Cyber Essentials (v3.2 and v3.3) asks for a second step on every account that reaches personal information from the internet, so every
 * role needs one, officers included. A passkey counts as both steps, which keeps clocking in quick on a phone.
 */
export const needsSecondStep = (_role: Role | "platform"): boolean => true;
