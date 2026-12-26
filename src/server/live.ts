import "server-only";
import { logError } from "./log";
import { Client } from "pg";

/**
 * Live updates. Each instance keeps one listening connection and passes on "something changed in this organisation" to its own open screens.
 * No content travels this way. If the connection drops, screens are told to refresh once it is back.
 */
type Listener = (topic: string) => void;
type Hub = { listeners: Map<string, Set<Listener>>; client: Client | null; starting: boolean };
const shared = globalThis as typeof globalThis & { vardrenLive?: Hub };
const hub: Hub = (shared.vardrenLive ??= { listeners: new Map(), client: null, starting: false });

async function connect(): Promise<void> {
  if (hub.client || hub.starting) return;
  hub.starting = true;
  const client = new Client({ connectionString: process.env.DATABASE_URL, keepAlive: true });
  const lost = () => { if (hub.client === client) hub.client = null; client.removeAllListeners("notification"); client.end().catch(() => undefined); if (hub.listeners.size) setTimeout(connect, 2000); };
  client.on("error", lost);
  client.on("end", () => { if (hub.client === client) lost(); });
  client.on("notification", (n) => {
    const { org, topic } = JSON.parse(n.payload ?? "{}");
    hub.listeners.get(org)?.forEach((tell) => tell(topic));
  });
  try {
    await client.connect();
    await client.query("listen vardren_live");
    hub.client = client;
    hub.listeners.forEach((set) => set.forEach((tell) => tell("all")));
  } catch (error) {
    logError("live updates could not connect", error);
    client.removeAllListeners("end");
    if (hub.listeners.size) setTimeout(connect, 5000);
  } finally {
    hub.starting = false;
  }
}
export function listen(org: string, tell: Listener): () => void {
  const set = hub.listeners.get(org) ?? new Set<Listener>();
  set.add(tell);
  hub.listeners.set(org, set);
  void connect();
  return () => { set.delete(tell); if (!set.size) hub.listeners.delete(org); };
}
