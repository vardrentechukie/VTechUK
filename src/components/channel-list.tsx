import { Building2, Hash, Lock, Megaphone, MessageSquareText, ShieldAlert, Users } from "lucide-react";
import type { ChannelRow } from "@/server/chat";

const icon = (c: ChannelRow) => (c.kind === "direct" ? null : c.kind === "announcement" ? Megaphone : c.kind === "client" ? Building2 : c.kind === "thread" ? (c.topic === "Incident" ? ShieldAlert : MessageSquareText) : c.members ? Lock : c.roles ? Users : Hash);
const initials = (name: string) => name.split(/[ ,]+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
const ago = (d: Date | null) => { if (!d) return ""; const m = Math.round((Date.now() - new Date(d).getTime()) / 60000); return m < 1 ? "now" : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`; };

/** Every conversation, with search and filters at the top. Plain links, so it works without signal from the phone's cache. */
export const ChannelList = ({ channels, base, current, q = "", show = "" }: { channels: ChannelRow[]; base: string; current?: string; q?: string; show?: string }) => {
  const open = channels.filter((c) => !c.archived), closed = channels.filter((c) => c.archived);
  const shown = show === "unread" ? open.filter((c) => c.unread > 0) : show === "ack" ? open.filter((c) => c.to_ack > 0) : open;
  const unread = open.filter((c) => c.unread > 0).length, ack = open.reduce((n, c) => n + c.to_ack, 0);
  const row = (c: ChannelRow) => { const Icon = icon(c); return <li key={c.id}><a className="convo" href={`${base}/${c.id}`} aria-current={c.id === current ? "page" : undefined}>
    <span className={`convo-face ${c.kind}`} aria-hidden>{Icon ? <Icon /> : initials(c.name)}</span>
    <span className="convo-main"><span className="convo-top"><strong>{c.name}</strong><small>{ago(c.last_at)}</small></span>
      <span className="convo-last">{c.to_ack > 0 ? <b className="convo-ack">Please acknowledge</b> : c.last ?? (c.site ? `People at ${c.site}` : "No messages yet")}</span></span>
    {c.unread > 0 && <span className="count" aria-label={`${c.unread} unread`}>{c.unread}</span>}</a></li>; };
  return <nav className="panel convos" aria-label="Conversations">
    <form className="convo-find" action={base} role="search"><input className="input" type="search" name="q" defaultValue={q} placeholder="Search messages" aria-label="Search messages" /></form>
    <div className="convo-filters" role="group" aria-label="Show">
      <a href={base} aria-current={!show ? "true" : undefined}>All</a>
      <a href={`${base}?show=unread`} aria-current={show === "unread" ? "true" : undefined}>Unread{unread ? ` ${unread}` : ""}</a>
      {ack > 0 && <a href={`${base}?show=ack`} aria-current={show === "ack" ? "true" : undefined}>To acknowledge {ack}</a>}
    </div>
    {shown.length ? <ul className="convo-list">{shown.map(row)}</ul> : <p className="muted small" style={{ padding: "8px 12px" }}>{show ? "Nothing here." : "No conversations yet."}</p>}
    {closed.length > 0 && !show && <details className="convo-closed"><summary className="small muted">Closed ({closed.length})</summary><ul className="convo-list">{closed.map(row)}</ul></details>}
  </nav>;
};
