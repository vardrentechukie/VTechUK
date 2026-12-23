import type { Metadata } from "next";
import { headers } from "next/headers";
import { brand } from "@/config/brand";
import { whenText } from "@/domain/time";
import { SiteReportView } from "@/components/site-report";
import { Head } from "@/components/ui";
import { openShare } from "@/server/evidence";
import { callerAddress } from "@/server/web";
export const metadata: Metadata = { title: "Shared with you", referrer: "no-referrer" };
export const dynamic = "force-dynamic";
export default async function Share({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params, s = await openShare(decodeURIComponent(token), callerAddress(new Request("http://local", { headers: await headers() })), false);
  if (!s) return <main className="doorway"><div className="hello"><h1>This link does not work</h1></div><div className="in"><p>It may have expired or been stopped. Ask the person who sent it for a new one.</p></div></main>;
  return <main style={{ maxWidth: 900, margin: "0 auto" }}><Head tint="yellow" title={s.kind === "site_report" ? "Site report" : s.label} actions={s.kind !== "site_report" && <a className="btn" href={`/api/files/share/${token}`}>Download</a>}>Shared by {s.organisation}. This link works until {whenText(s.expires)}.</Head><div className="page">{s.report ? <SiteReportView r={s.report} /> : <p>Downloads are recorded. Please do not pass this link on.</p>}<p className="small muted">Sent with {brand.name}.</p></div></main>;
}
