import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { brand } from "@/config/brand";
import { clientNoticeGate } from "@/server/data-protection";
import { DpGate } from "@/components/dp-gate";
import { whenText } from "@/domain/time";
import { ClientOut } from "@/components/client-gate";
import { Empty, Head, Panel } from "@/components/ui";
import { clientChannels } from "@/server/chat-client";
export const metadata: Metadata = { title: "Messages", referrer: "no-referrer" };
export const dynamic = "force-dynamic";
export default async function ClientMessages() {
  const gate = await clientNoticeGate();
  const list = await clientChannels();
  if (!list) redirect("/client");
  /* eslint-disable @next/next/no-img-element */
  return <><header className="mast plainmast"><a href="/client"><img className="mark" src={brand.assets.wordmark} alt={brand.name} width={122} height={26} /></a><div className="row"><a className="btn quiet small" href="/client">Back to your account</a><ClientOut /></div></header>
    <main style={{ maxWidth: 860, margin: "0 auto" }}><Head title="Messages">Conversations with your security company. Only you, your colleagues with access to the same sites, and the staff who look after your account can read them.</Head><div className="page">
      <Panel flush>{list.length ? <ul className="convo-list">{list.map((c) => <li key={c.id}><a className="convo" href={`/client/messages/${c.id}`}><span className="convo-face client" aria-hidden>{c.name.slice(0, 2).toUpperCase()}</span><span className="convo-main"><span className="convo-top"><strong>{c.name}</strong><small>{c.last_at ? whenText(c.last_at) : ""}</small></span><span className="convo-last">{c.topic || (c.site ? `About ${c.site}` : "")}{c.archived ? " · Closed" : ""}</span></span>{c.unread > 0 && <span className="count">{c.unread}</span>}</a></li>)}</ul> : <Empty>Your security company has not started a conversation with you yet.</Empty>}</Panel>
    </div></main>{gate && <DpGate notice={gate} to="client" />}</>;
}
