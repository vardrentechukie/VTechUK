export function handoverEligibility(input: {
  templateId: unknown; state: unknown; siteId: unknown; assignedSites: string[];
  outgoingUserId: string; incomingUserId: string; accepted: boolean; canRead: boolean;
}): "unavailable" | "own" | "accepted" | null {
  if (input.templateId !== "shift-handover" || typeof input.siteId !== "string" || !input.assignedSites.includes(input.siteId) || !input.canRead) return "unavailable";
  if (input.accepted) return "accepted";
  if (input.state !== "submitted") return "unavailable";
  if (input.outgoingUserId === input.incomingUserId) return "own";
  return null;
}
