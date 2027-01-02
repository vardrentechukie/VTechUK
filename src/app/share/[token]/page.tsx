import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { brand } from "@/config/brand";
import { whenText } from "@/domain/time";
import { ShareGate } from "@/components/share-gate";
import { SiteReportView } from "@/components/site-report";
import { Head } from "@/components/ui";
import { openShare, shareCookie } from "@/server/evidence";
import { callerAddress } from "@/server/web";
export const metadata: Metadata = { robots: { index: false, follow: false }, title: "Shared with you", referrer: "no-referrer" };
export const dynamic = "force-dynamic";
export default async function Share({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params, s = await openShare(decodeURIComponent(token), callerAddress(new Request("http://local", { headers: await headers() })), (await cookies()).get(shareCookie)?.value, false);
  if (!s) return <main className="doorway"><div className="hello"><h1>This link does not work</h1></div><div className="in"><p>It may have expired or been stopped. Ask the person who sent it for a new one.</p></div></main>;
  if (!s.confirmed) return <main className="doorway"><div className="hello"><h1>{s.organisation} has shared something with you</h1></div><ShareGate token={token} email={s.email} /></main>;
  return <main style={{ maxWidth: 900, margin: "0 auto" }}><Head title={s.kind === "site_report" ? "Site report" : s.label} actions={s.kind !== "site_report" && <a className="btn" href={`/api/files/share/${token}`}>Download</a>}>Shared by {s.organisation}. This link works until {whenText(s.expires)}.</Head><div className="page">{s.report ? <SiteReportView guest r={s.report} /> : <p>{s.watermark ? "Your copy carries your email address and the time of each download." : "Downloads are recorded."} Please do not pass this link on.</p>}<p className="small muted">Sent with {brand.name}.</p></div></main>;
}
