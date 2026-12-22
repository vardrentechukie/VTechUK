/** Platform announcements shown inside company workspaces. Pure rules shared by the server and the tests. */
export const announcementSeverities = ["info", "warning", "critical"] as const;
export type AnnouncementSeverity = (typeof announcementSeverities)[number];

export type AnnouncementRow = {
  id: string; title: string; body: string; severity: AnnouncementSeverity; audience_all: boolean; organization_ids: string[];
  starts_at: string; ends_at: string | null; withdrawn_at: string | null;
};

/** Whether a company should see an announcement at a given time. */
export function announcementVisible(row: AnnouncementRow, organizationId: string, now: number): boolean {
  if (row.withdrawn_at) return false;
  if (Date.parse(row.starts_at) > now) return false;
  if (row.ends_at && Date.parse(row.ends_at) <= now) return false;
  return row.audience_all || row.organization_ids.includes(organizationId);
}

/** Critical notices stay on screen until they end or are withdrawn; people cannot dismiss them. */
export const dismissible = (severity: AnnouncementSeverity) => severity !== "critical";

export type AnnouncementStatus = "scheduled" | "live" | "ended" | "withdrawn";
export function announcementStatus(row: Pick<AnnouncementRow, "starts_at" | "ends_at" | "withdrawn_at">, now: number): AnnouncementStatus {
  if (row.withdrawn_at) return "withdrawn";
  if (Date.parse(row.starts_at) > now) return "scheduled";
  if (row.ends_at && Date.parse(row.ends_at) <= now) return "ended";
  return "live";
}

/** Text is shown as plain text only. Control characters are removed; line breaks are kept. */
export const cleanAnnouncementText = (text: string) => text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
