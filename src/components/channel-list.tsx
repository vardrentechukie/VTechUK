import type { ChannelRow } from "@/server/chat";
export const ChannelList = ({ channels, base, current }: { channels: ChannelRow[]; base: string; current?: string }) => {
  const part = (title: string, rows: ChannelRow[]) => rows.length > 0 && <div><p className="small muted" style={{ padding: "8px 12px 4px" }}>{title}</p>{rows.map((c) => <a key={c.id} href={`${base}/${c.id}`} aria-current={c.id === current ? "page" : undefined}>{c.name}{c.unread > 0 && <span className="count" aria-label={`${c.unread} unread`}>{c.unread}</span>}</a>)}</div>;
  return <nav className="panel channels" style={{ padding: 8 }} aria-label="Channels">{part("Channels", channels.filter((c) => c.kind !== "direct"))}{part("Direct messages", channels.filter((c) => c.kind === "direct"))}{!channels.length && <p className="muted" style={{ padding: 12 }}>No channels yet.</p>}</nav>;
};
