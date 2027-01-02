import type { Metadata } from "next";
import { ReferenceForm } from "@/components/apply-form";
import { dateText } from "@/domain/time";
import { openReference } from "@/server/recruit";
export const metadata: Metadata = { title: "Give a reference", referrer: "no-referrer", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";
export default async function Reference({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params, r = await openReference(decodeURIComponent(token));
  if (!r) return <main className="doorway"><div className="hello"><h1>This link does not work</h1></div><div className="in"><p>It may have been used already, replaced by a newer email, or expired. If you still want to give a reference, reply to the company that asked.</p></div></main>;
  return <main className="doorway"><div className="hello"><h1>A reference for {r.person}</h1><p>{r.company} asked for this because {r.person} gave your name{r.organisation ? ` at ${r.organisation}` : ""}{r.from ? `, for ${dateText(r.from)} to ${r.to ? dateText(r.to) : "now"}` : ""}.</p></div><div className="in"><ReferenceForm token={token} person={r.person} from={r.from} to={r.to} /></div></main>;
}
