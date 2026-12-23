"use client";
import { openDB, type DBSchema } from "idb";
import { act, sendFile, sha256, type Reply, type Sending } from "./client";

/**
 * The field app's outbox. Everything an officer sends is written to the phone first, then sent in order. Each entry carries an id made here, so
 * sending it twice stores it once. Entries belong to the person who wrote them and are only ever sent under their sign-in.
 */
export type Entry = { key?: number; person: string; label: string; at: string; action?: { name: string; input: Record<string, unknown> }; file?: Sending & { recordId: string; blob: Blob }; problem?: string };
interface Schema extends DBSchema { outbox: { key: number; value: Entry; indexes: { person: string } } }
const open = () => openDB<Schema>("vardren-field", 1, { upgrade(db) { db.createObjectStore("outbox", { keyPath: "key", autoIncrement: true }).createIndex("person", "person"); } });
const changed = () => window.dispatchEvent(new Event("vardren-outbox"));

export const waiting = async (person: string) => (await open()).getAllFromIndex("outbox", "person", person);
export async function discard(key: number) { await (await open()).delete("outbox", key); changed(); }
export async function retry(entry: Entry) { const { problem: _old, ...rest } = entry; void _old; await (await open()).put("outbox", rest); changed(); }

export async function queueAction(person: string, label: string, name: string, input: Record<string, unknown>) {
  await (await open()).add("outbox", { person, label, at: new Date().toISOString(), action: { name, input } });
  changed();
}
export async function queueFile(person: string, recordId: string, file: File, mime: string) {
  const meta = { id: crypto.randomUUID(), filename: file.name || "photo.jpg", mime, size: file.size, sha256: await sha256(file) };
  await (await open()).add("outbox", { person, label: `File: ${meta.filename}`, at: new Date().toISOString(), file: { ...meta, recordId, blob: file } });
  changed();
}
export type Result = { sent: Map<string, Reply>; stopped: "" | "offline" | "signed-out" | "problem" };
/** Sends what is waiting, oldest first. Only one tab sends at a time. An entry the server refuses is kept, with the reason, until the officer deals with it. */
export async function flush(person: string): Promise<Result> {
  const work = async (): Promise<Result> => {
    const sent = new Map<string, Reply>();
    let refused = false;
    for (const entry of await waiting(person)) {
      if (entry.problem) { refused = true; continue; }
      const reply = entry.action ? await act(entry.action.name, entry.action.input) : await sendFile("evidence", entry.file!.recordId, entry.file!.blob, { id: entry.file!.id, filename: entry.file!.filename, mime: entry.file!.mime, size: entry.file!.size, sha256: entry.file!.sha256 });
      if (reply.ok) { await (await open()).delete("outbox", entry.key!); sent.set(String(entry.action?.input.id ?? entry.file?.id), reply); changed(); continue; }
      if (reply.status === 0 || reply.status >= 500 || reply.status === 429) return { sent, stopped: "offline" };
      if (reply.status === 401) return { sent, stopped: "signed-out" };
      await (await open()).put("outbox", { ...entry, problem: reply.error });
      sent.set(String(entry.action?.input.id ?? entry.file?.id), reply);
      refused = true; changed();
    }
    return { sent, stopped: refused ? "problem" : "" };
  };
  return navigator.locks ? navigator.locks.request("vardren-outbox", work) : work();
}
