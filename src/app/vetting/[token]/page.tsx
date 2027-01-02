import type { Metadata } from "next";
import { CandidatePortal, type PortalData } from "@/components/candidate-portal";
import { openPortal } from "@/server/candidate";
export const metadata: Metadata = { title: "Your vetting", referrer: "no-referrer", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";
/** The page a person being vetted fills in. The link is the key; it reaches only their own case. */
export default async function Vetting({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params, t = decodeURIComponent(token), v = await openPortal(t);
  if (!v) return <main className="doorway"><div className="hello"><h1>This link does not work</h1></div><div className="in"><p>It may have been replaced by a newer email, closed, or have run out after 30 days. Ask the company that sent it for a new one.</p></div></main>;
  return <main className="doorway"><div className="hello"><h1>Hello {v.first}</h1><p>{v.company} needs a few things from you to finish your vetting. It takes about 20 minutes, and you can do it a bit at a time.</p></div><div className="in" style={{ maxWidth: 720 }}><CandidatePortal token={t} data={JSON.parse(JSON.stringify(v)) as PortalData} /></div></main>;
}
