/**
 * Pure rules for the conversation list: which category a conversation belongs to, how filters and ordering work, and when a mute applies.
 * Shared by the screen and the tests. Nothing here decides who may read a conversation; the server does that.
 */
export type ListChannel = {
  id: string; kind: "direct" | "group" | "site" | "regional" | "announcement" | "incident" | "client"; name: string;
  unread: number; lastAt: string | null; pinned: boolean; archived: boolean; mutedUntil: string | null;
};

export const categories = ["all", "unread", "direct", "teams", "sites", "control", "incidents", "announcements", "support"] as const;
export type Category = (typeof categories)[number];

export const categoryLabel: Record<Category, string> = {
  all: "All conversations", unread: "Unread", direct: "Direct messages", teams: "Teams", sites: "Sites", control: "Control", incidents: "Incidents", announcements: "Announcements", support: "Support",
};

/** Control and Support have no conversations until the control room and support work lands, so they are hidden while empty. */
const hiddenWhenEmpty: Category[] = ["control", "support"];

/** The single category a conversation sits under. Client conversations are shown with Support, which is where outside requests belong. */
export function categoryOf(channel: Pick<ListChannel, "kind">): Exclude<Category, "all" | "unread"> {
  switch (channel.kind) {
    case "direct": return "direct";
    case "group": case "regional": return "teams";
    case "site": return "sites";
    case "incident": return "incidents";
    case "announcement": return "announcements";
    case "client": return "support";
  }
}

/** Short wording for the tab strip, where "All conversations" would crowd out the other tabs. */
export const categoryChip: Record<Category, string> = { all: "All", unread: "Unread", direct: "Direct", teams: "Teams", sites: "Sites", control: "Control", incidents: "Incidents", announcements: "Announcements", support: "Support" };

export const isMuted = (channel: Pick<ListChannel, "mutedUntil">, now = Date.now()) => channel.mutedUntil !== null && Date.parse(channel.mutedUntil) > now;

export function matches(channel: ListChannel, category: Category, archived: boolean): boolean {
  if (channel.archived !== archived) return false;
  if (category === "all") return true;
  if (category === "unread") return channel.unread > 0;
  return categoryOf(channel) === category;
}

/** Pinned first, then most recent activity, then name. Conversations with no messages sink below those with some. */
export function ordered<T extends ListChannel>(channels: T[]): T[] {
  return [...channels].sort((a, b) =>
    Number(b.pinned) - Number(a.pinned) ||
    (Date.parse(b.lastAt ?? "") || 0) - (Date.parse(a.lastAt ?? "") || 0) ||
    a.name.localeCompare(b.name));
}

export type CategoryCount = { id: Category; label: string; count: number; unread: number };

/** Counts for the category rail. Muted conversations are counted but their unread number does not add to the badge. */
export function categoryCounts(channels: ListChannel[], now = Date.now()): CategoryCount[] {
  const live = channels.filter((channel) => !channel.archived);
  return categories
    .map((id) => {
      const inCategory = live.filter((channel) => matches(channel, id, false));
      return { id, label: categoryLabel[id], count: inCategory.length, unread: inCategory.filter((channel) => !isMuted(channel, now)).reduce((sum, channel) => sum + channel.unread, 0) };
    })
    .filter((row) => !hiddenWhenEmpty.includes(row.id) || row.count > 0);
}

/** Choices for muting: null means "until I turn it back on" (stored as far in the future). */
export const muteOptions = [{ id: "hour", label: "For 1 hour", ms: 3_600_000 }, { id: "day", label: "For 24 hours", ms: 86_400_000 }, { id: "week", label: "For 7 days", ms: 604_800_000 }, { id: "always", label: "Until I turn it on", ms: null }] as const;
export const MUTE_FOREVER = "2999-12-31T00:00:00.000Z";
export function muteUntil(optionId: string, now = Date.now()): string | null {
  const option = muteOptions.find((item) => item.id === optionId);
  if (!option) return null;
  return option.ms === null ? MUTE_FOREVER : new Date(now + option.ms).toISOString();
}
