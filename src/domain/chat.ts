/**
 * Rules for the rebuilt messaging model. Pure functions so the server and the tests share one definition of who may
 * read, who may post and what each kind of reader is shown.
 */
export type ChatChannelRow = {
  id: string; organization_id: string; kind: string; access: "members" | "organisation" | "site"; posting: "all" | "supervisors";
  name: string; site_id: string | null; restricted: boolean; archived_at: string | null; last_seq: number;
};

export type StaffReader = { isMember: boolean; memberRole?: string; supervisor: boolean; command: boolean; permittedSites: string[] };

/** A staff member may read a channel they belong to, or that the organisation or their sites share, unless it is restricted. */
export function staffMayRead(channel: Pick<ChatChannelRow, "access" | "restricted" | "archived_at" | "site_id" | "kind">, who: StaffReader): boolean {
  if (channel.archived_at) return false;
  const lead = who.supervisor || who.command;
  if (channel.access === "members") {
    if (channel.kind === "client") return lead || who.isMember;
    return who.isMember && (channel.kind === "direct" || !channel.restricted || lead);
  }
  if (channel.restricted && !lead) return false;
  if (channel.access === "site") return channel.site_id !== null && who.permittedSites.includes(channel.site_id);
  return true;
}

export function staffMayPost(channel: Pick<ChatChannelRow, "access" | "posting" | "restricted" | "archived_at" | "site_id" | "kind">, who: StaffReader): boolean {
  if (!staffMayRead(channel, who) || who.memberRole === "read_only") return false;
  return channel.posting === "all" || who.supervisor || who.command;
}

export type MessageRow = {
  id: string; organization_id: string; channel_id: string; seq: number; created_at: string; kind: string; priority: string; body: string; reply_to: string | null; mentions: string[];
  file: unknown; visibility: "internal" | "shared"; sender_kind: "staff" | "client" | "system"; sender_user_id: string | null;
  sender_client_id: string | null; sender_label: string | null; edited_at: string | null; edit_count: number; withdrawn_at: string | null;
};

export type Presented = {
  id: string; seq: number; at: string; kind: string; priority: string; body: string | null; withdrawn: boolean;
  edited: { at: string; count: number } | null; replyTo: string | null; mentions: string[]; file: unknown; shared: boolean;
  from: { kind: "staff" | "client" | "team" | "system"; id: string | null; name: string };
  reactions: { emoji: string; by: string[]; mine: boolean }[]; pinned: boolean; mine: boolean;
};

export type PresentContext = {
  viewer: { kind: "staff" | "client"; id: string };
  names: Map<string, string>; clientNames: Map<string, string>;
  latestEdit: Map<string, string>; reactions: Map<string, { emoji: string; by: string[] }[]>; pinned: Set<string>;
};

export const TEAM_NAME = "Security team";

/** Clients only ever see messages marked shared, with staff shown as the team and clients shown as the client, never as a person. */
export function visibleToViewer(message: Pick<MessageRow, "visibility" | "sender_kind" | "sender_client_id">, viewer: PresentContext["viewer"]): boolean {
  if (viewer.kind === "staff") return true;
  if (message.visibility !== "shared") return false;
  return true;
}

export function presentMessage(row: MessageRow, c: PresentContext): Presented {
  const client = c.viewer.kind === "client";
  const withdrawn = row.withdrawn_at !== null;
  const mine = c.viewer.kind === "staff" ? row.sender_user_id === c.viewer.id : row.sender_client_id === c.viewer.id;
  let from: Presented["from"];
  if (row.sender_kind === "client") from = { kind: "client", id: client ? null : row.sender_client_id, name: (row.sender_client_id && c.clientNames.get(row.sender_client_id)) || "Client" };
  else if (client) from = { kind: "team", id: null, name: TEAM_NAME };
  else if (row.sender_kind === "staff" && row.sender_user_id) from = { kind: "staff", id: row.sender_user_id, name: c.names.get(row.sender_user_id) ?? row.sender_label ?? "Team member" };
  else from = { kind: "system", id: null, name: row.sender_label ?? "Operations" };
  const reactions = client ? [] : (c.reactions.get(row.id) ?? []).map((r) => ({ emoji: r.emoji, by: r.by, mine: r.by.includes(c.viewer.id) }));
  return {
    id: row.id, seq: row.seq, at: row.created_at, kind: row.kind, priority: row.priority,
    body: withdrawn ? null : (c.latestEdit.get(row.id) ?? row.body), withdrawn,
    edited: row.edited_at && !withdrawn ? { at: row.edited_at, count: row.edit_count } : null,
    replyTo: row.reply_to, mentions: client ? [] : row.mentions, file: withdrawn ? null : row.file, shared: row.visibility === "shared",
    from, reactions, pinned: c.pinned.has(row.id), mine,
  };
}

/** Which kinds and priorities a sender may use. Broadcasts, critical priority and sharing to clients are for supervisors and control. */
export function sendProblem(input: { kind: string; priority: string; visibility: string }, lead: boolean): string | null {
  if (input.kind === "alert" && input.visibility === "shared") return "Emergency alerts stay inside the team.";
  if (input.kind === "broadcast" && !lead) return "Only supervisors and control can send broadcasts.";
  if (input.kind === "alert") return null;
  if (input.priority === "critical" && !lead) return "Only supervisors and control can send critical messages.";
  if (input.visibility === "shared" && !lead) return "Only supervisors and control can share a message with a client.";
  return null;
}

export type NotifySetting = "all" | "mentions" | "urgent" | "none";
/** Most staff messages a person may send in a minute. Stops a stuck device or script flooding a channel. */
export const SEND_LIMIT_PER_MINUTE = 30;
/**
 * Whether a push alert should reach a member, given their setting for the channel. Critical messages and broadcasts always get through.
 * Push is only attempted for urgent, critical, broadcast or mentioning messages, so "all" and "urgent" differ only for mentions.
 */
export function pushWanted(setting: NotifySetting | null | undefined, message: { priority: string; kind: string; mentioned: boolean }, mutedUntil?: string | null, now = Date.now()): boolean {
  if (message.priority === "critical" || message.kind === "broadcast" || message.kind === "alert") return true;
  // A mute silences ordinary and urgent messages and mentions. Critical messages, alerts and broadcasts above always get through.
  if (mutedUntil && Date.parse(mutedUntil) > now) return false;
  switch (setting ?? "all") {
    case "none": return false;
    case "urgent": return message.priority === "urgent";
    case "mentions": return message.mentioned;
    default: return message.priority === "urgent" || message.mentioned;
  }
}
/** Search text is trimmed and length-limited; anything shorter than two characters is not searched. */
export function searchTerm(input: string): string | null {
  const term = input.trim().replace(/\s+/g, " ").slice(0, 100);
  return term.length >= 2 ? term : null;
}
