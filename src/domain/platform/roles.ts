/**
 * Platform console roles. Pure, so the server and the tests share one definition.
 *  - owner:     everything, including who else may use the console.
 *  - support:   read everything the console shows, and give or revoke support access.
 *  - read_only: read what the console shows.
 * Nobody here can see a company's own records, whatever the role.
 */
export const platformRoles = ["owner", "support", "read_only"] as const;
export type PlatformRole = (typeof platformRoles)[number];
export const roleLabels: Record<PlatformRole, string> = { owner: "Owner", support: "Support", read_only: "Read only" };
export const roleSummaries: Record<PlatformRole, string> = {
  owner: "Everything, including companies, modules and who can use the console.",
  support: "Read everything the console shows, and give or revoke support access.",
  read_only: "Read what the console shows. Cannot change anything.",
};

export type Permission = "read" | "support" | "manage_companies" | "manage_admins";
const grants: Record<PlatformRole, readonly Permission[]> = {
  owner: ["read", "support", "manage_companies", "manage_admins"],
  support: ["read", "support"],
  read_only: ["read"],
};
export const can = (role: PlatformRole, permission: Permission) => grants[role].includes(permission);

/** What each console action needs. An action not listed here is refused. */
export const actionPermission: Record<string, Permission> = {
  "platform.overview": "read", "platform.company": "read", "platform.auditLog": "read", "platform.admins": "read", "platform.security": "read", "platform.theoUsage": "read", "platform.jobs": "read", "platform.announcements": "read",
  "platform.createSupportCode": "support", "platform.revokeSupport": "support",
  "platform.setTheo": "manage_companies", "platform.createCompany": "manage_companies", "platform.updateCompany": "manage_companies", "platform.inviteOwner": "manage_companies", "platform.revokeOwnerInvite": "manage_companies", "platform.setPlan": "manage_companies",
  "platform.setModules": "manage_companies", "platform.suspend": "manage_companies", "platform.signOutCompany": "manage_companies", "platform.setTheoLimits": "manage_companies", "platform.createAnnouncement": "manage_companies", "platform.withdrawAnnouncement": "manage_companies", "platform.restore": "manage_companies",
  "platform.addAdmin": "manage_admins", "platform.setAdminRole": "manage_admins", "platform.removeAdmin": "manage_admins",
};
export const mayRun = (role: PlatformRole, action: string) => { const needed = actionPermission[action]; return !!needed && can(role, needed); };

export type AdminChange =
  | { kind: "setRole"; targetId: string; role: PlatformRole }
  | { kind: "remove"; targetId: string };
export type AdminRow = { userId: string; role: PlatformRole; enabled: boolean };

/**
 * Refuses a change that would lock people out: changing or removing yourself, or leaving the console with no owner.
 * `configuredOwners` is the number of owners set by the server's environment lists, which can always get in.
 * Returns the reason, or null when the change is allowed.
 */
export function guardAdminChange(actorId: string, change: AdminChange, admins: readonly AdminRow[], configuredOwners: number): string | null {
  if (change.targetId === actorId) return "You cannot change or remove your own access. Ask another owner.";
  const target = admins.find((row) => row.userId === change.targetId && row.enabled);
  if (!target) return "That person is not a platform administrator.";
  const losesOwner = target.role === "owner" && (change.kind === "remove" || change.role !== "owner");
  if (losesOwner) {
    const others = admins.filter((row) => row.enabled && row.role === "owner" && row.userId !== target.userId).length;
    if (others + configuredOwners === 0) return "The console must keep at least one owner.";
  }
  return null;
}
