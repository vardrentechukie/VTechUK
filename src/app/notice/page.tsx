import type { Metadata } from "next";
import { brand } from "@/config/brand";
import { legal, unfilled } from "@/config/legal";
import { DpiaView, NoticeView } from "@/components/dpia-view";
import { Panel } from "@/components/ui";
import { dpia } from "@/domain/dpia";
import { whenText } from "@/domain/time";
import { myNotice } from "@/server/data-protection";
import { homeFor } from "@/domain/access";
import { signedIn } from "@/server/principal";
export const metadata: Metadata = { title: "Data protection notice", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";
/** Anyone signed in can read the notice they acknowledged, and the DPIA summary, at any time. */
export default async function NoticePage() {
  const p = await signedIn(), { notice, acknowledged, approved } = await myNotice(p);
  /* eslint-disable @next/next/no-img-element */
  return <><header className="mast plainmast"><a href={homeFor(p.role)}><img className="mark" src={brand.assets.wordmark} alt={brand.name} width={122} height={26} /></a><a className="btn quiet small" href={homeFor(p.role)}>Back</a></header>
    <main className="page" style={{ maxWidth: 860, margin: "0 auto" }}>
      <h1>{notice.title}</h1>
      <p className="small muted">Version {notice.version}. {acknowledged ? `You acknowledged version ${acknowledged.version} on ${whenText(acknowledged.at)}.` : "Not acknowledged yet."}</p>
      <Panel><NoticeView n={notice} /></Panel>
      <div id="dpia"><Panel title="The impact assessment, in summary"><DpiaView d={dpia(legal ?? unfilled)} approved={approved} summary /></Panel></div>
    </main></>;
}
