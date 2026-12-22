/**
 * Roles and capabilities. Pure rules: no I/O.
 * The server derives the principal from a verified token and the database. The browser never supplies a role or an organisation.
 */
export const roles = ["officer", "supervisor", "controller", "administrator"] as const;
export type Role = (typeof roles)[number];

export const capabilities = [
  "record.create",
  "record.submit",
  "record.review",
  "record.amend",
  "record.read",
  "live.read",
  "job.sweep",
  "admin.manage",
] as const;
export type Capability = (typeof capabilities)[number];

const grants: Record<Role, readonly Capability[]> = {
  officer: ["record.create", "record.submit", "record.read"],
  supervisor: ["record.create", "record.submit", "record.review", "record.amend", "record.read", "live.read"],
  controller: ["record.create", "record.read", "live.read"],
  administrator: ["record.create", "record.submit", "record.review", "record.amend", "record.read", "live.read", "admin.manage"],
};

export function can(role: Role, capability: Capability): boolean {
  return grants[role].includes(capability);
}

/**
 * Which records a person may read.
 * Officers see records they wrote. Supervisors and controllers see records on their assigned sites.
 * Administrators see the whole organisation.
 */
export type ReadScope =
  | { kind: "own"; personId: string }
  | { kind: "sites"; siteIds: readonly string[] }
  | { kind: "all" };

export function readScope(principal: { role: Role; personId: string; siteIds: readonly string[] }): ReadScope {
  if (principal.role === "administrator") return { kind: "all" };
  if (principal.role === "officer") return { kind: "own", personId: principal.personId };
  return { kind: "sites", siteIds: principal.siteIds };
}
