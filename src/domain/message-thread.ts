import { sameSender } from "./sender.ts";
import type { Message } from "@/services/mock/data/ops";

/**
 * Sent messages are immutable (they are evidence), so reactions, edits, withdrawals and pins are stored as
 * small follow-up "event" messages that point at their target. This module folds those events back into the
 * conversation, and is shared by the client and the server rules so both agree on what an event may do.
 */
export const EVENT_KINDS = ["reaction", "edit", "withdraw", "pin", "share"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

type Loose = { kind?: unknown; file?: unknown; ack?: unknown };

export const isEventKind = (kind: unknown): kind is EventKind => typeof kind === "string" && (EVENT_KINDS as readonly string[]).includes(kind);
export const isEvent = (message: { kind?: unknown }) => isEventKind(message.kind);
/** Only ordinary typed text can be edited. Files, alerts, broadcasts and check-ins stay exactly as sent. */
export const isEditable = (message: Loose) => !message.file && (message.kind === undefined || message.kind === "message");
/** Anything that asked someone to acknowledge it must stay on the record. */
export const isWithdrawable = (message: Loose) => !isEventKind(message.kind) && (message.ack as { required?: boolean } | undefined)?.required !== true && message.kind !== "alert";

export type Reaction = { emoji: string; by: string[] };
export type ThreadMessage = Message & {
  reactions: Reaction[];
  /** Latest wording when the sender edited the message. `text` stays the original so the record is intact. */
  edited?: { at: string; text: string; count: number; history: { at: string; text: string }[] };
  /** Shown on the client page when a supervisor has shared it. */
  shared?: { by: string; at: string };
  withdrawn?: { at: string };
  pinned?: { by: string; at: string };
};

export type Thread = { items: ThreadMessage[]; byId: Map<string, ThreadMessage>; pins: ThreadMessage[] };

const byTime = (a: Message, b: Message) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id);

/** Display text: the latest edit, or the original. */
export const shownText = (message: ThreadMessage) => message.edited?.text ?? message.text;

export function buildThread(all: readonly Message[], channel: string): Thread {
  const inChannel = all.filter((message) => message.channel === channel).sort(byTime);
  const items: ThreadMessage[] = [];
  const byId = new Map<string, ThreadMessage>();
  for (const message of inChannel) {
    if (isEvent(message)) continue;
    const entry: ThreadMessage = { ...message, reactions: [] };
    items.push(entry);
    byId.set(entry.id, entry);
  }

  const reactions = new Map<string, Map<string, Set<string>>>();
  for (const event of inChannel) {
    if (!isEvent(event) || !event.targetId) continue;
    const target = byId.get(event.targetId);
    if (!target) continue;
    if (event.kind === "reaction") {
      const emoji = event.emoji;
      if (!emoji || emoji.length > 16) continue;
      const perTarget = reactions.get(target.id) ?? new Map<string, Set<string>>();
      const people = perTarget.get(emoji) ?? new Set<string>();
      if (event.op === "remove") people.delete(event.from); else people.add(event.from);
      perTarget.set(emoji, people);
      reactions.set(target.id, perTarget);
    } else if (event.kind === "edit") {
      if (!sameSender(event, target) || !isEditable(target) || target.withdrawn) continue;
      target.edited = { at: event.at, text: event.text, count: (target.edited?.count ?? 0) + 1, history: [...(target.edited?.history ?? []), { at: event.at, text: event.text }] };
    } else if (event.kind === "withdraw") {
      if (!sameSender(event, target) || !isWithdrawable(target)) continue;
      target.withdrawn ??= { at: event.at };
    } else if (event.kind === "share") {
      if (event.op === "remove") delete target.shared; else target.shared = { by: event.from, at: event.at };
    } else if (event.kind === "pin") {
      if (event.op === "remove") delete target.pinned; else target.pinned = { by: event.from, at: event.at };
    }
  }
  for (const [id, perTarget] of reactions) {
    const target = byId.get(id)!;
    target.reactions = [...perTarget].filter(([, people]) => people.size > 0).map(([emoji, people]) => ({ emoji, by: [...people] }));
  }
  const pins = items.filter((item) => item.pinned && !item.withdrawn).sort((a, b) => (b.pinned!.at).localeCompare(a.pinned!.at));
  return { items, byId, pins };
}

/** The server applies the same rules before it stores an event, so a client cannot forge one. */
export function eventProblem(
  event: { kind: EventKind; from: string; channel: string; emoji?: string; op?: string; text: string; ack?: { required?: boolean } },
  target: Record<string, unknown> | null,
  canPin: boolean,
  supervisor: boolean = canPin,
): string | null {
  if (event.ack?.required) return "This kind of message cannot require acknowledgement.";
  if (!target || target.channel !== event.channel || isEventKind(target.kind)) return "That message is not in this conversation.";
  if (event.kind === "reaction") {
    if (!event.emoji || event.emoji.length > 16) return "Choose a reaction.";
    if (event.op !== "add" && event.op !== "remove") return "Reactions must be added or removed.";
  }
  if (event.kind === "share") {
    if (event.op !== "add" && event.op !== "remove") return "Sharing must be added or removed.";
    if (!supervisor) return "Only supervisors can share updates with a client.";
    if (target.file) return "Files cannot be shared on the client page.";
  }
  if (event.kind === "pin") {
    if (event.op !== "add" && event.op !== "remove") return "Pins must be added or removed.";
    if (!canPin) return "You cannot pin messages in this conversation.";
  }
  if (event.kind === "edit") {
    if (!sameSender(target, event)) return "You can only edit your own messages.";
    if (!isEditable(target)) return "This message cannot be edited.";
  }
  if (event.kind === "withdraw") {
    if (!sameSender(target, event)) return "You can only withdraw your own messages.";
    if (!isWithdrawable(target)) return "Messages that need acknowledgement cannot be withdrawn.";
  }
  return null;
}
